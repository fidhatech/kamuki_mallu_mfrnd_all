"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AuthedShell } from "../../components/AuthedShell";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Switch } from "../../components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import { api } from "../../lib/api";
import type { BypassNumber, Role } from "../../lib/types";

const emptyForm = {
  phone: "",
  code: "",
  role: "user" as Role,
  name: "",
  note: "",
  isActive: true,
};

function BypassNumbers() {
  const [entries, setEntries] = useState<BypassNumber[]>([]);
  const [bypassEnabled, setBypassEnabled] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<BypassNumber | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BypassNumber | null>(null);
  const [form, setForm] = useState(emptyForm);

  const load = useCallback(async () => {
    const res = await api.bypassNumbers();
    if (res.ok && res.data) {
      setEntries(res.data.bypassNumbers);
      setBypassEnabled(res.data.bypassEnabled);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const create = async () => {
    if (!form.phone || !form.code || !form.name) return;
    const res = await api.createBypassNumber(form);
    toast(res.ok ? "Bypass number created" : (res.error ?? "Failed to create"));
    if (res.ok) {
      setCreateOpen(false);
      setForm(emptyForm);
      load();
    }
  };

  const saveEdit = async () => {
    if (!editTarget) return;
    const res = await api.updateBypassNumber(editTarget.id, {
      code: editTarget.code,
      role: editTarget.role,
      name: editTarget.name,
      note: editTarget.note,
      isActive: editTarget.isActive,
    });
    toast(res.ok ? "Bypass number updated" : (res.error ?? "Failed to update"));
    if (res.ok) {
      setEditTarget(null);
      load();
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const res = await api.deleteBypassNumber(deleteTarget.id);
    toast(res.ok ? "Bypass number deleted" : (res.error ?? "Failed to delete"));
    setDeleteTarget(null);
    load();
  };

  return (
    <div className="space-y-4">
      {!bypassEnabled && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
          BYPASS_ENABLED is off — every entry below is inert regardless of its own status.
        </div>
      )}

      <div className="flex justify-end">
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          New bypass number
        </Button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Phone</TableHead>
              <TableHead>Code</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Note</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {entries.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="py-10 text-center text-muted-foreground">
                  No bypass numbers.
                </TableCell>
              </TableRow>
            )}
            {entries.map((e) => (
              <TableRow key={e.id}>
                <TableCell className="font-mono text-sm">{e.phone}</TableCell>
                <TableCell className="font-mono text-sm">{e.code}</TableCell>
                <TableCell>
                  <Badge variant="outline">{e.role}</Badge>
                </TableCell>
                <TableCell>{e.name}</TableCell>
                <TableCell className="max-w-40 truncate text-sm text-muted-foreground">
                  {e.note ?? "—"}
                </TableCell>
                <TableCell>
                  <Badge variant={e.isActive ? "secondary" : "outline"}>
                    {e.isActive ? "active" : "inactive"}
                  </Badge>
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="outline" onClick={() => setEditTarget(e)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(e)}>
                      Delete
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New bypass number</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Phone</Label>
              <Input
                placeholder="+917869088589"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Code (4-8 digits)</Label>
              <Input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Role</Label>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={form.role === "user" ? "default" : "outline"}
                  onClick={() => setForm({ ...form, role: "user" })}
                >
                  User
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={form.role === "service_provider" ? "default" : "outline"}
                  onClick={() => setForm({ ...form, role: "service_provider" })}
                >
                  Creator
                </Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Name</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>Note (optional)</Label>
              <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button disabled={!form.phone || !form.code || !form.name} onClick={create}>
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editTarget} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit bypass number</DialogTitle>
          </DialogHeader>
          {editTarget && (
            <div className="space-y-3">
              <p className="font-mono text-sm text-muted-foreground">{editTarget.phone}</p>
              <div className="space-y-1.5">
                <Label>Code</Label>
                <Input
                  value={editTarget.code}
                  onChange={(e) => setEditTarget({ ...editTarget, code: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Name</Label>
                <Input
                  value={editTarget.name}
                  onChange={(e) => setEditTarget({ ...editTarget, name: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Note</Label>
                <Input
                  value={editTarget.note ?? ""}
                  onChange={(e) => setEditTarget({ ...editTarget, note: e.target.value })}
                />
              </div>
              <div className="flex items-center justify-between">
                <Label>Active</Label>
                <Switch
                  checked={editTarget.isActive}
                  onCheckedChange={(checked) => setEditTarget({ ...editTarget, isActive: checked })}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditTarget(null)}>
              Cancel
            </Button>
            <Button onClick={saveEdit}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {deleteTarget?.name}?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This bypass number will no longer accept its fixed code. This cannot be undone.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmDelete}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function BypassNumbersPage() {
  return (
    <AuthedShell>
      <BypassNumbers />
    </AuthedShell>
  );
}
