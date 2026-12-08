import { Link } from "@tanstack/react-router";
import {
  ArrowRightLeft,
  CalendarPlus,
  ChevronDown,
  Circle,
  Edit3,
  MapPin,
  NotebookPen,
  Trash2,
  UserPlus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Lead } from "@/hooks/use-leads";

export type LeadAction =
  "edit" | "status" | "assign" | "request" | "collab" | "activity" | "task" | "delete";

export function LeadActionsMenu({
  lead,
  canEdit,
  canContribute,
  canCollab,
  manager,
  pending,
  onAction,
  onShowOnMap,
}: {
  lead: Lead;
  canEdit: boolean;
  canContribute: boolean;
  canCollab: boolean;
  manager: boolean;
  pending: boolean;
  onAction: (action: LeadAction) => void;
  onShowOnMap?: ((lead: Lead) => void) | undefined;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline" className="ml-auto h-8 gap-1 px-2.5">
          Lead Actions <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {canEdit && (
          <>
            <DropdownMenuItem onSelect={() => onAction("edit")}>
              <Edit3 /> Edit lead
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onAction("status")}>
              <Circle /> Change status
            </DropdownMenuItem>
          </>
        )}
        {canContribute && (
          <>
            <DropdownMenuItem onSelect={() => onAction("activity")}>
              <NotebookPen /> Log activity / check-in
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onAction("task")}>
              <CalendarPlus /> Follow-up
            </DropdownMenuItem>
          </>
        )}
        {manager && (
          <DropdownMenuItem onSelect={() => onAction("assign")}>
            <ArrowRightLeft /> {lead.owner_id ? "Transfer" : "Assign"}
          </DropdownMenuItem>
        )}
        {!pending && (
          <DropdownMenuItem onSelect={() => onAction("request")}>
            <ArrowRightLeft /> {manager ? "Request cross-team transfer" : "Request transfer"}
          </DropdownMenuItem>
        )}
        {canCollab && (
          <DropdownMenuItem onSelect={() => onAction("collab")}>
            <UserPlus /> Add collaborator
          </DropdownMenuItem>
        )}
        {lead.latitude != null &&
          (onShowOnMap ? (
            <DropdownMenuItem onSelect={() => onShowOnMap(lead)}>
              <MapPin /> Show on map
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem asChild>
              <Link to="/map" search={{ lead: lead.id }}>
                <MapPin /> Open on map
              </Link>
            </DropdownMenuItem>
          ))}
        {manager && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive" onSelect={() => onAction("delete")}>
              <Trash2 /> Delete lead
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
