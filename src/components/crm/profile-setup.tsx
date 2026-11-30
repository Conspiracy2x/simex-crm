import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Upload, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/hooks/use-me";
import { validateUpload } from "@/lib/feature-data";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { PersonAvatar } from "./person-avatar";
export function ProfileSetup({
  onComplete,
  onboarding = false,
}: {
  onComplete?: () => void;
  onboarding?: boolean;
}) {
  const me = useMe();
  const qc = useQueryClient();
  const ref = useRef<HTMLInputElement>(null);
  const pendingPaths = useRef<string[]>([]);
  const [name, setName] = useState(me.profile.full_name);
  const [phone, setPhone] = useState(me.profile.phone ?? "");
  const [gender, setGender] = useState(me.profile.gender ?? "none");
  const [title, setTitle] = useState(me.profile.job_title ?? "");
  const [path, setPath] = useState(me.profile.avatar_path);
  const [busy, setBusy] = useState(false);
  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      validateUpload(file, true, true);
      const next = `${me.id}/${crypto.randomUUID()}`;
      const { error } = await supabase.storage
        .from("profile-pictures")
        .upload(next, file, { contentType: file.type });
      if (error) throw error;
      pendingPaths.current.push(next);
      setPath(next);
    } catch (e) {
      toast.error((e as { message: string }).message);
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = "";
    }
  }
  async function save() {
    setBusy(true);
    try {
      const { error } = await supabase.rpc("save_my_profile", {
        _name: name,
        _phone: phone,
        _gender: gender === "none" ? "" : gender,
        _job_title: title,
        ...(path ? { _avatar_path: path } : {}),
      });
      if (error) throw error;
      const oldPaths = [
        ...pendingPaths.current.filter((p) => p !== path),
        ...(me.profile.avatar_path && me.profile.avatar_path !== path
          ? [me.profile.avatar_path]
          : []),
      ];
      if (oldPaths.length) await supabase.storage.from("profile-pictures").remove(oldPaths);
      pendingPaths.current = [];
      await qc.invalidateQueries({ queryKey: ["me"] });
      await qc.invalidateQueries({ queryKey: ["people"] });
      toast.success("Profile saved");
      onComplete?.();
    } catch (e) {
      toast.error((e as { message: string }).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="flex flex-wrap items-center gap-3">
        <PersonAvatar person={{ ...me.profile, avatar_path: path }} className="size-16" />
        <input
          ref={ref}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => void upload(e.target.files?.[0])}
        />
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => ref.current?.click()}
        >
          <Upload />
          Profile picture
        </Button>
        {path && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Remove profile picture"
            disabled={busy}
            onClick={() => setPath(null)}
          >
            <Trash2 />
          </Button>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="setup-name">Full name</Label>
        <Input
          id="setup-name"
          required
          minLength={2}
          maxLength={200}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="setup-phone">Phone (optional)</Label>
        <Input
          id="setup-phone"
          type="tel"
          maxLength={50}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="setup-gender">Gender (optional)</Label>
        <Select value={gender} onValueChange={setGender}>
          <SelectTrigger id="setup-gender" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Not specified</SelectItem>
            <SelectItem value="female">Female</SelectItem>
            <SelectItem value="male">Male</SelectItem>
            <SelectItem value="other">Other</SelectItem>
            <SelectItem value="prefer_not_to_say">Prefer not to say</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="setup-title">Designation / job title (optional)</Label>
        <Input
          id="setup-title"
          maxLength={120}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <Button type="submit" className="w-full sm:w-auto" disabled={busy}>
        {busy ? "Saving…" : onboarding ? "Complete setup" : "Save profile"}
      </Button>
    </form>
  );
}
