import { cn } from "@/lib/utils";

// The marketing pages show performance figures and customer quotes that are
// written as product targets and sample copy. None are computed from real
// call data, so every page that shows them carries this note until they are.
export function IllustrativeNote({ className }: { className?: string }) {
  return (
    <p className={cn("text-xs text-muted-foreground", className)}>
      Figures, customer names and quotes on this site are illustrative examples of what Meridian is
      designed to deliver. They are not measured results or statements from real customers.
    </p>
  );
}
