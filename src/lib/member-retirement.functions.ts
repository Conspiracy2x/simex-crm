import { createServerFn } from "@tanstack/react-start";
import type { PreservedFile } from "./member-storage.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const retireMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        target: z.string().uuid(),
        scope: z.enum(["account", "exclusive"]),
        manager: z.string().uuid().nullable(),
        revision: z.string().regex(/^[0-9a-f]{32}$/),
        confirm: z.literal("DELETE"),
        reviewed: z.literal(true),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { userId, supabase } = context;
    const { data: actor } = await supabase
      .from("profiles")
      .select("organization_id,status")
      .eq("id", userId)
      .single();
    const { data: role } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId)
      .single();
    if (userId === data.target || actor?.status !== "active" || role?.role !== "developer")
      throw new Error("Developer access required");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as SupabaseClient;
    const step = async (_step: string) => {
      const { error, data: result } = await db.rpc("crm_member_retire", {
        _actor: userId,
        _target: data.target,
        _scope: data.scope,
        _manager: data.manager,
        _revision: data.revision,
        _confirm: data.confirm,
        _step,
      });
      if (error) throw new Error("Review the latest impact and retry.");
      return result as {
        done: boolean;
        pictures: string[];
        files: string[];
        preserve?: PreservedFile[];
      };
    };
    const plan = await step("prepare");
    if (plan.done) return true;
    let stage = "storage_failed";
    try {
      const { preserveMemberFile } = await import("./member-storage.server");
      for (const file of plan.preserve ?? []) {
        await preserveMemberFile(db, actor.organization_id, file, async (_id, _step) => {
          const { data: result, error } = await db.rpc("crm_member_storage_step", {
            _actor: userId,
            _target: data.target,
            _revision: data.revision,
            _id,
            _step,
          });
          if (error) throw new Error("File ownership or reference verification failed");
          return result as string;
        });
      }
      const paths = plan.pictures;
      if (
        paths.some(
          (path) =>
            !path.startsWith(data.target + "/") ||
            path.split("/").some((s) => !s || s === "." || s === ".."),
        )
      )
        throw new Error();
      for (let i = 0; i < paths.length; i += 100) {
        const { error } = await db.storage.from("profile-pictures").remove(paths.slice(i, i + 100));
        if (error) throw error;
      }
      for (let i = 0; i < plan.files.length; i += 100) {
        const paths = plan.files.slice(i, i + 100);
        if (
          paths.some(
            (path) =>
              !path.startsWith(actor.organization_id + "/") ||
              !/^([a-f0-9-]{36}\/){2}[a-f0-9-]{36}$/.test(path),
          )
        )
          throw new Error();
        const { error } = await db.storage.from("lead-assets").remove(paths);
        if (error) throw error;
      }
      await step("verify_storage");
      stage = "auth_failed";
      const { error } = await db.auth.admin.deleteUser(data.target);
      if (error && error.code !== "user_not_found") throw error;
      if (!(await step("finish")).done) throw new Error();
      return true;
    } catch {
      await step(stage).catch(() => undefined);
      throw new Error(
        stage === "storage_failed"
          ? "File preservation or cleanup incomplete. Shared files remain protected. Resume member cleanup to retry."
          : "Authentication cleanup incomplete. Check retained Storage ownership and retry.",
      );
    }
  });
