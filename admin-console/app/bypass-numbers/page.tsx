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
import type { BypassNumber } from "../../lib/types";

type BypassRole = BypassNumber["role"];

const emptyForm = {
  phone: "",
  code: "",
  role: "user" as BypassRole,
  name: "",
  note: "",
  isActive: true,
  expiresAt: "",
};

const formatExpiry = (value: string | null) =>
  value ? new Date(value).toLocaleDateString() : "never";

function RoleToggle({ value, onChange }: { value: BypassRole; onChange: (r: BypassRole) => void }) {
  return (
    <div className="flex gap-2">
      <Button
        type="button"
        size="sm"
        variant={value === "user" ? "default" : "outline"}
        onClick={() => onChange("user")}
      >
        User
      </Button>
      <Button
        type="button"
        size="sm"
        variant={value === "service_provider" ? "default" : "outline"}
        onClick={() => onChange("service_provider")}
      >
        Creator
      </Button>
    </div>
  );
}

function BypassNumbers() {
  const [entries, setEntries] = useState<BypassNumber[]>([]);
  const [bypassEnabled, setBypassEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<BypassNumber | null>(null);
  const [editExpiry, setEditExpiry] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<BypassNumber | null>(null);
  const [form, setForm] = useState(emptyForm);

  const load = useCallback(async () => {
    const res = await api.bypassNumbers();
    if (res.ok && res.data) {
      setEntries(res.data.bypassNumbers);
      setBypassEnabled(res.data.bypassEnabled);
    } else {
      toast.error(res.error ?? "Failed to load bypass numbers");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const create = async () => {
    if (!form.phone || !form.code || !form.name) return;
    const res = await api.createBypassNumber({
      phone: form.phone,
      code: form.code,
      role: form.role,
      name: form.name,
      note: form.note || undefined,
      isActive: form.isActive,
      expiresAt: form.expiresAt || null,
    });
    toast(res.ok ? "Bypass number created" : (res.error ?? "Failed to create"));
    if (res.ok) {
      setCreateOpen(false);
      setForm(emptyForm);
      load();
    }
  };

  const openEdit = (entry: BypassNumber) => {
    setEditTarget(entry);
    setEditExpiry(entry.expiresAt ? entry.expiresAt.slice(0, 10) : "");
  };

  const saveEdit = async () => {
    if (!editTarget) return;
    const res = await api.updateBypassNumber(editTarget.id, {
      code: editTarget.code,
      role: editTarget.role,
      name: editTarget.name,
      note: editTarget.note,
      isActive: editTarget.isActive,
      expiresAt: editExpiry || null,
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
              <TableHead>Expires</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!loading && entries.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="py-10 text-center text-muted-foreground">
                  No bypass numbers.
                </TableCell>
              </TableRow>
            )}
            {entries.map((e) => (
              <TableRow key={e.id} className="animate-in fade-in slide-in-from-bottom-1 duration-300">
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
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {formatExpiry(e.expiresAt)}
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="outline" onClick={() => openEdit(e)}>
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
              <Label htmlFor="bn-phone">Phone</Label>
              <Input
                id="bn-phone"
                placeholder="+917869088589"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bn-code">Code (4-8 digits)</Label>
              <Input
                id="bn-code"
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label id="bn-role-label">Role</Label>
              <div aria-labelledby="bn-role-label">
                <RoleToggle value={form.role} onChange={(role) => setForm({ ...form, role })} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bn-name">Name</Label>
              <Input
                id="bn-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bn-note">Note (optional)</Label>
              <Input
                id="bn-note"
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bn-expires">Expires (optional)</Label>
              <Input
                id="bn-expires"
                type="date"
                value={form.expiresAt}
                onChange={(e) => setForm({ ...form, expiresAt: e.target.value })}
              />
            </div>
            <div className="flex items-center justify-between">
              <Label htmlFor="bn-active">Active</Label>
              <Switch
                id="bn-active"
                checked={form.isActive}
                onCheckedChange={(checked) => setForm({ ...form, isActive: checked })}
              />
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
                <Label htmlFor="bn-edit-code">Code</Label>
                <Input
                  id="bn-edit-code"
                  value={editTarget.code}
                  onChange={(e) => setEditTarget({ ...editTarget, code: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label id="bn-edit-role-label">Role</Label>
                <div aria-labelledby="bn-edit-role-label">
                  <RoleToggle
                    value={editTarget.role}
                    onChange={(role) => setEditTarget({ ...editTarget, role })}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bn-edit-name">Name</Label>
                <Input
                  id="bn-edit-name"
                  value={editTarget.name}
                  onChange={(e) => setEditTarget({ ...editTarget, name: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bn-edit-note">Note</Label>
                <Input
                  id="bn-edit-note"
                  value={editTarget.note ?? ""}
                  onChange={(e) => setEditTarget({ ...editTarget, note: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bn-edit-expires">Expires</Label>
                <Input
                  id="bn-edit-expires"
                  type="date"
                  value={editExpiry}
                  onChange={(e) => setEditExpiry(e.target.value)}
                />
              </div>
              <div className="flex items-center justify-between">
                <Label htmlFor="bn-edit-active">Active</Label>
                <Switch
                  id="bn-edit-active"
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
