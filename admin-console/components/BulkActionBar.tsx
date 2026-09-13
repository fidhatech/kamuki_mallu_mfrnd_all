"use client";

import { useState } from "react";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Textarea } from "./ui/textarea";

export interface BulkAction {
  label: string;
  variant?: "destructive" | "secondary" | "outline";
  needsReason?: boolean;
  onConfirm: (reason?: string) => Promise<void>;
}

export function BulkActionBar({
  count,
  actions,
  onClear,
}: {
  count: number;
  actions: BulkAction[];
  onClear: () => void;
}) {
  const [pending, setPending] = useState<BulkAction | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  if (count === 0) return null;

  const run = async (action: BulkAction, withReason?: string) => {
    setBusy(true);
    await action.onConfirm(withReason);
    setBusy(false);
    setPending(null);
    setReason("");
  };

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-full border border-border bg-card px-4 py-2">
      <span className="text-sm font-medium">{count} selected</span>
      <div className="flex flex-1 flex-wrap justify-end gap-2">
        {actions.map((action) => (
          <Button
            key={action.label}
            size="sm"
            variant={action.variant ?? "secondary"}
            disabled={busy}
            onClick={() => (action.needsReason ? setPending(action) : run(action))}
          >
            {action.label}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={onClear}>
          Clear
        </Button>
      </div>

      <Dialog open={!!pending} onOpenChange={(open) => !open && setPending(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pending?.label} {count} item(s)
            </DialogTitle>
          </DialogHeader>
          <Textarea
            placeholder="Reason the affected creators/posts will see — required"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button
              variant={pending?.variant ?? "destructive"}
              disabled={!reason.trim() || busy}
              onClick={() => pending && run(pending, reason.trim())}
            >
              {pending?.label}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
