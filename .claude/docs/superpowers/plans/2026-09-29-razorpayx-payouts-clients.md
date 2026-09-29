# RazorpayX Payouts — Admin Console + Flutter Implementation Plan

> **For agentic workers:** Implemented natively in the same session — see Execution Note.
> Depends on the backend plan (`2026-09-29-razorpayx-payouts-backend.md`) being done first —
> every endpoint below must exist and be tested before this plan's API calls can be verified
> against a running backend.

**Goal:** The admin console gets a Payouts page (queue, send/reject/reconcile, provider +
policy settings). The Flutter app's already-built withdrawal screens get their status enum
reconciled to the real backend contract, gain a new "Add payout method" screen, and go live.

**Architecture:** Admin console: a new page mirroring `app/payments/page.tsx`'s structure, new
types, new `lib/api.ts` methods, new nav entry, new audit labels. Flutter: two small edits to
already-built files (`withdrawal_model.dart`, `withdrawal_controller.dart`,
`withdraw_view.dart`) plus one new screen and one flag flip.

**Tech Stack:** Next.js 16 / shadcn/ui (existing), Flutter/GetX (existing).

**Spec:** `.claude/docs/superpowers/specs/2026-09-29-razorpayx-payouts-design.md`

## Global Constraints

- Status values everywhere: `pending | processing | paid | rejected | failed | cancelled` — no
  `approved`.
- Cursor pagination on the withdrawal history/queue lists.
- Match existing visual language exactly (shadcn primitives + `Segmented`/`Dialog`/`Table` in
  admin console; `AppColors`/`AppTextStyles`/`GradientButton` in Flutter) — run
  `frontend-design:frontend-design` before writing the two genuinely new UI surfaces (the admin
  Payouts page's layout choices beyond a straight `payments/page.tsx` copy, and the Flutter Add
  Payout Method screen) so they read as designed, not templated.
- Money-moving actions (Send, switching to razorpayx) get a confirm dialog; Reject requires a
  non-empty reason, same as creator-suspend.

## Review Focus

- A creator with zero payout methods must see a clear "add one" path from `withdraw_view.dart`,
  not a dead end (the current empty state has no tap target — this plan adds one).
- The admin Payouts page must handle `availableProviders` not including `razorpayx` (no env vars
  set yet) the same way `payments/page.tsx` handles `!liveConfigured` — a disabled option with an
  explanatory line, not a crash.
- A rejected/failed withdrawal's `rejectionReason` must be visible in both the admin queue and
  the creator's own history — it already renders in `withdraw_view.dart`'s `_HistoryRow`; confirm
  the admin table shows it too.
- The Add Payout Method form must reject an obviously malformed UPI id or a bank form missing a
  field client-side (fast feedback) in addition to the server's 400 — don't rely on the server
  round trip alone for the everyday typo case.
- Flipping `withdrawalsEnabled` must be the literal last step — verify the whole flow against a
  real running backend first, per the file's own header comment.

---

### Task 1: Admin console types + API client methods

**Files:**
- Modify: `admin-console/lib/types.ts`
- Modify: `admin-console/lib/api.ts`

**Interfaces:**
- Produces: `WithdrawalStatus`, `WithdrawalRequest`, `PayoutSettings`, `PayoutPolicy` types;
  `api.payoutPolicy()`, `api.setPayoutPolicy()`, `api.payoutSettings()`, `api.setPayoutProvider()`,
  `api.withdrawals()`, `api.sendWithdrawal()`, `api.markPaidWithdrawal()`, `api.rejectWithdrawal()`,
  `api.reconcileWithdrawal()` — exact names Task 3's page calls.

- [ ] **Step 1: Add types**, right after the existing Payments section in `lib/types.ts`:

```ts
/* ---------- Payouts (creator withdrawals) ---------- */

export type PayoutProvider = "manual" | "razorpayx";
export type WithdrawalStatus = "pending" | "processing" | "paid" | "rejected" | "failed" | "cancelled";

export interface PayoutSettings {
  provider: PayoutProvider;
  availableProviders: PayoutProvider[];
}

export interface PayoutPolicy {
  minimumCredits: number;
  creditToMinor: number;
  currency: string;
  feeMinor: number;
}

export interface WithdrawalRequest {
  id: string;
  userId: string;
  credits: number;
  amountMinor: number;
  currency: string;
  status: WithdrawalStatus;
  payoutMethodLabel: string;
  rejectionReason: string | null;
  requestedAt: string;
  settledAt: string | null;
}
```

- [ ] **Step 2: Add API methods** at the end of `lib/api.ts`'s admin section:

```ts
/* ───────────── Admin: payouts (creator withdrawals) ───────────── */

payoutSettings: () => request<PayoutSettings>("/api/admin/payout-settings"),

setPayoutProvider: (provider: PayoutProvider) =>
  request<{ provider: PayoutProvider }>("/api/admin/payout-settings", {
    method: "PATCH",
    body: JSON.stringify({ provider }),
  }),

payoutPolicy: () => request<PayoutPolicy>("/api/admin/payout-policy"),

setPayoutPolicy: (policy: Partial<PayoutPolicy>) =>
  request<PayoutPolicy>("/api/admin/payout-policy", { method: "PATCH", body: JSON.stringify(policy) }),

withdrawals: (p: { cursor?: Cursor; limit?: number; status?: WithdrawalStatus } = {}) =>
  request<{ withdrawals: WithdrawalRequest[]; nextCursor: Cursor }>(
    `/api/admin/withdrawals${qs({ cursor: p.cursor, limit: p.limit, status: p.status })}`,
  ),

sendWithdrawal: (id: string) => request<WithdrawalRequest>(`/api/admin/withdrawals/${id}/send`, { method: "POST" }),

markPaidWithdrawal: (id: string) =>
  request<WithdrawalRequest>(`/api/admin/withdrawals/${id}/mark-paid`, { method: "POST" }),

rejectWithdrawal: (id: string, reason: string) =>
  request<WithdrawalRequest>(`/api/admin/withdrawals/${id}/reject`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  }),

reconcileWithdrawal: (id: string) =>
  request<WithdrawalRequest>(`/api/admin/withdrawals/${id}/reconcile`, { method: "POST" }),
```
Check the exact `qs()` helper and `request<T>()` wrapper signature already in the file before
pasting — match its real name/casing, don't guess.

- [ ] **Step 3: Type-check**

Run: `cd admin-console && npx tsc --noEmit`
Expected: no new errors.

- [ ] **Step 4: Commit**

```bash
cd admin-console
git add lib/types.ts lib/api.ts
git commit -m "feat(payouts): add admin console types and api client methods for payouts"
```

---

### Task 2: Nav entry + audit labels

**Files:**
- Modify: `admin-console/components/AppShell.tsx`
- Modify: `admin-console/lib/auditLog.ts`

- [ ] **Step 1: Add the nav entry**, after `payments` in `NAV`:

```tsx
{ href: "/payouts", label: "Payouts", icon: Banknote },
```
Add `Banknote` to the `lucide-react` import list at the top of the file (check the existing
import line and extend it, don't add a second import statement).

- [ ] **Step 2: Add audit labels** to `ACTION_LABELS`:

```ts
admin_payout_send: "Payout sent",
admin_payout_reject: "Payout rejected",
admin_payout_reconcile: "Payout reconciled",
admin_payout_provider_change: "Payout provider switched",
admin_payout_policy_change: "Payout policy updated",
```

- [ ] **Step 3: Verify the app still builds**

Run: `cd admin-console && npm run build`

- [ ] **Step 4: Commit**

```bash
cd admin-console
git add components/AppShell.tsx lib/auditLog.ts
git commit -m "feat(payouts): add payouts nav entry and audit log labels"
```

---

### Task 3: `app/payouts/page.tsx`

**Files:**
- Create: `admin-console/app/payouts/page.tsx`

**Interfaces:**
- Consumes: everything from Task 1, plus `creators/page.tsx`'s reason-required reject `Dialog`
  pattern and `payments/page.tsx`'s `ModeCard`/table/confirm-dialog structure (both already read
  in full this session).

- [ ] **Step 1: Before writing the page, run it through `frontend-design:frontend-design`** for
  the layout decisions that go beyond a straight copy of `payments/page.tsx`: how the
  provider-toggle card, the policy editor, and the four row-actions (Send/Reject/Reconcile/Mark
  paid, not all shown on every row) sit together without crowding the table.

- [ ] **Step 2: Build the page.** Structure (adapt exact JSX from the design pass, but every
  data flow below must be present):

  - `SettingsCard`: `Segmented` `manual`/`razorpayx` toggle. Switching **into** `razorpayx` opens
    a confirm `Dialog` ("Every payout from this point on moves real money through RazorpayX...")
    — the inverse of `ModeCard`'s test→live framing, since `manual` is this feature's safe
    default. Disabled with an explanatory line when `razorpayx` isn't in `availableProviders`.
  - `PolicyCard`: three number `Input`s (`minimumCredits`, `creditToMinor`, `feeMinor`) + a Save
    button calling `setPayoutPolicy`.
  - Status filter `Select` with options `all, pending, processing, paid, rejected, failed,
    cancelled`.
  - `Table` columns: When, Creator (userId, shortened), Amount (credits + `formatMinor`), Method
    (`payoutMethodLabel`), Status (`Badge`), Action.
  - Row actions, all via one `pendingAction` dialog state (mirrors `refundTarget` in
    `payments/page.tsx`) rather than four separate dialog booleans:
    - `pending` → **Send** (confirm dialog) and **Reject** (reason-required `Textarea` dialog,
      copy `creators/page.tsx`'s exact pattern).
    - `processing` + provider `manual` → **Mark paid**.
    - `processing` + provider `razorpayx` → **Reconcile**.
    - terminal statuses → no action, just the `rejectionReason`/`settledAt` shown inline like
      `payments/page.tsx` shows `refundedAt`.
  - `useEffect`-driven load on mount + status-filter change, `loadMore` cursor pagination — copy
    `payments/page.tsx`'s exact `useCallback`/`useState` shape (already read in full).

- [ ] **Step 3: Run the dev server and manually exercise the page against the running backend**
  (requires Task backend-8 done and the backend running with `PAYOUT_PROVIDER=manual`):
  create a withdrawal via the Flutter app or a raw `curl` POST, confirm it appears `pending`,
  Send it, Mark paid it, confirm the row updates without a manual refresh.

Run: `cd admin-console && npm run dev` (then check `http://localhost:3000/payouts` in a browser)

- [ ] **Step 4: Commit**

```bash
cd admin-console
git add app/payouts/page.tsx
git commit -m "feat(payouts): add admin console payouts page"
```

---

### Task 4: Flutter — status enum reconciliation

**Files:**
- Modify: `frontend/lib/data/models/withdrawal_model.dart`
- Modify: `frontend/lib/controllers/withdrawal_controller.dart`
- Modify: `frontend/lib/views/creator_console/withdraw_view.dart`
- Test: `frontend/test/withdrawal_status_test.dart` (new)

- [ ] **Step 1: Write the failing test**

```dart
// frontend/test/withdrawal_status_test.dart
import 'package:flutter_test/flutter_test.dart';
import 'package:fidha_dating_app/data/models/withdrawal_model.dart';

void main() {
  group('withdrawalStatusFrom', () {
    test('parses processing and failed', () {
      expect(withdrawalStatusFrom('processing'), WithdrawalStatus.processing);
      expect(withdrawalStatusFrom('failed'), WithdrawalStatus.failed);
    });

    test('no longer parses approved as a distinct state', () {
      expect(withdrawalStatusFrom('approved'), WithdrawalStatus.unknown);
    });
  });
}
```

- [ ] **Step 2: Run it, confirm it fails**

Run: `cd frontend && export PATH="$HOME/development/flutter/bin:$PATH" && flutter test test/withdrawal_status_test.dart`

- [ ] **Step 3: Update the enum** in `withdrawal_model.dart`:

```dart
enum WithdrawalStatus { pending, processing, paid, rejected, failed, cancelled, unknown }

WithdrawalStatus withdrawalStatusFrom(String? raw) {
  switch (raw) {
    case 'pending':
      return WithdrawalStatus.pending;
    case 'processing':
      return WithdrawalStatus.processing;
    case 'paid':
      return WithdrawalStatus.paid;
    case 'rejected':
      return WithdrawalStatus.rejected;
    case 'failed':
      return WithdrawalStatus.failed;
    case 'cancelled':
      return WithdrawalStatus.cancelled;
    default:
      return WithdrawalStatus.unknown;
  }
}
```
Update the class doc comment above `WithdrawalStatus` (currently quotes the old "no withdrawal"
line from `creator-profiles.md` as the reason nothing exists — now stale) to instead note this
is the live contract, matching `payoutService.js`.

Update `isTerminal` on `WithdrawalRequest` to also include `failed`:

```dart
bool get isTerminal =>
    status == WithdrawalStatus.paid ||
    status == WithdrawalStatus.rejected ||
    status == WithdrawalStatus.failed ||
    status == WithdrawalStatus.cancelled;
```

- [ ] **Step 4: Update `withdrawal_controller.dart`'s `held` getter**:

```dart
int get held => history
    .where((w) =>
        w.status == WithdrawalStatus.pending ||
        w.status == WithdrawalStatus.processing)
    .fold<int>(0, (sum, w) => sum + w.credits);
```

- [ ] **Step 5: Update `withdraw_view.dart`'s `_HistoryRow` status switch**:

```dart
final (label, color) = switch (request.status) {
  WithdrawalStatus.pending => ('Pending', AppColors.coral),
  WithdrawalStatus.processing => ('Processing', AppColors.violet),
  WithdrawalStatus.paid => ('Paid', AppColors.success),
  WithdrawalStatus.rejected => ('Rejected', AppColors.error),
  WithdrawalStatus.failed => ('Failed', AppColors.error),
  WithdrawalStatus.cancelled => ('Cancelled', AppColors.textSecondary),
  WithdrawalStatus.unknown => ('—', AppColors.textSecondary),
};
```

- [ ] **Step 6: Run the test, confirm it passes, then run the full existing test suite**

Run: `cd frontend && export PATH="$HOME/development/flutter/bin:$PATH" && flutter test`
Expected: PASS, including the pre-existing suite (25 files) — this confirms the enum rename
didn't break `edit_profile_view_test.dart` or anything else that happens to touch this model.

- [ ] **Step 7: Commit**

```bash
cd frontend
git add lib/data/models/withdrawal_model.dart lib/controllers/withdrawal_controller.dart \
  lib/views/creator_console/withdraw_view.dart test/withdrawal_status_test.dart
git commit -m "feat(payouts): reconcile WithdrawalStatus with the live backend contract"
```

---

### Task 5: Flutter — Add Payout Method screen

**Files:**
- Create: `frontend/lib/views/creator_console/add_payout_method_view.dart`
- Modify: `frontend/lib/controllers/withdrawal_controller.dart` (if `addMethod` needs no
  change — it already exists per the earlier read; confirm and only touch it if the request
  shape needs adjusting)
- Modify: `frontend/lib/views/creator_console/withdraw_view.dart` (wire the empty state + method
  list to open the new screen)
- Test: `frontend/test/add_payout_method_test.dart` (new)

**Interfaces:**
- Consumes: `WithdrawalController.addMethod({required type, required details})` (already exists,
  confirmed in the earlier read of `withdrawal_controller.dart` lines 138-150).

- [ ] **Step 1: Run `frontend-design:frontend-design`** for this screen's layout before writing
  it — it's the one genuinely new surface in the whole feature; it should feel like it belongs
  next to `withdraw_view.dart`, not like a bare form.

- [ ] **Step 2: Write the failing test** (repository-level, no widget pump needed — mirrors
  `topup_razorpay_flow_test.dart`'s style):

```dart
// frontend/test/add_payout_method_test.dart
import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:fidha_dating_app/core/network/api_client.dart';
import 'package:fidha_dating_app/data/repositories/withdrawal_repository.dart';

void main() {
  group('WithdrawalRepository.addMethod', () {
    test('POSTs type and details, parses the created method', () async {
      final requests = <http.Request>[];
      final api = ApiClient(
        httpClient: MockClient((request) async {
          requests.add(request);
          return http.Response(
            jsonEncode({'id': 'm1', 'type': 'upi', 'label': 'creator@okhdfcbank', 'verified': true, 'isDefault': true}),
            200,
          );
        }),
      );

      final method = await WithdrawalRepository(api).addMethod(
        type: 'upi',
        details: {'vpa': 'creator@okhdfcbank'},
      );

      expect(requests.single.method, 'POST');
      expect(jsonDecode(requests.single.body), {'type': 'upi', 'vpa': 'creator@okhdfcbank'});
      expect(method.verified, isTrue);
      expect(method.isDefault, isTrue);
    });
  });
}
```

- [ ] **Step 3: Run it, confirm it fails or passes** — `addMethod` already exists in the
  repository per the earlier read (`withdrawal_repository.dart:38-47`); this step is
  confirmation the existing contract still matches, not new production code. If it already
  passes, skip to Step 5.

Run: `cd frontend && export PATH="$HOME/development/flutter/bin:$PATH" && flutter test test/add_payout_method_test.dart`

- [ ] **Step 4: (Only if Step 3 failed)** fix `WithdrawalRepository.addMethod` to match.

- [ ] **Step 5: Build the screen** — a type toggle (bank/UPI, two tappable chips styled like
  `withdraw_view.dart`'s `_MethodRow`), then either a UPI `AppTextField` (single field, `vpa`) or
  three bank fields (`accountHolderName`, `ifsc`, `accountNumber`), a `GradientButton` calling
  `_controller.addMethod(...)`, client-side validation before the call (VPA contains `@`; bank
  fields all non-empty, IFSC exactly 11 chars) surfaced inline the same way `withdraw_view.dart`
  shows `validationError`. On success, `Get.back()` with a success `AppSnackbar`.

- [ ] **Step 6: Wire navigation** in `withdraw_view.dart`: the `EmptyState` for "No payout
  method" gets an `onTap`/trailing button opening `Get.to(() => const AddPayoutMethodView())`;
  add a small "+ Add method" affordance above the existing method list too, for a creator adding
  a second method.

- [ ] **Step 7: Run the full Flutter test suite**

Run: `cd frontend && export PATH="$HOME/development/flutter/bin:$PATH" && flutter test`

- [ ] **Step 8: Run `flutter analyze`**

Run: `cd frontend && export PATH="$HOME/development/flutter/bin:$PATH" && flutter analyze`

- [ ] **Step 9: Commit**

```bash
cd frontend
git add lib/views/creator_console/add_payout_method_view.dart \
  lib/views/creator_console/withdraw_view.dart test/add_payout_method_test.dart
git commit -m "feat(payouts): add the payout method entry screen"
```

---

### Task 6: Flip the flag

**Files:**
- Modify: `frontend/lib/core/config/app_config.dart`

- [ ] **Step 1: Manually run the whole flow once against a real backend** (`PAYOUT_PROVIDER=manual`
  is enough — this does not require RazorpayX credentials): sign in as a creator with a wallet
  balance, add a payout method, request a withdrawal, confirm it shows `pending` with the
  correct held amount, then as an admin Send it, Mark it paid, confirm the creator's history
  shows `Paid` and the held amount drops to zero.

- [ ] **Step 2: Flip the flag**

```dart
static const bool withdrawalsEnabled = true;
```
Update the doc comment above it (currently says the routes "do not exist").

- [ ] **Step 3: Run the full Flutter suite one final time**

Run: `cd frontend && export PATH="$HOME/development/flutter/bin:$PATH" && flutter test && flutter analyze`

- [ ] **Step 4: Commit**

```bash
cd frontend
git add lib/core/config/app_config.dart
git commit -m "feat(payouts): enable creator withdrawals"
```

## Execution Note

Native execution, same session, in order, backend plan first. Final review is a full read of
`git diff` across all three projects before considering the feature done — no per-task subagent
dispatch.
