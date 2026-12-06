# Firestore Security Rules Specification

## 1. Data Invariants
1. Every document lives under `/users/{userId}` or one of its private subcollections (`/private`, `/budgets`, `/preferences`, `/shopping`, `/expenses`, `/reminders`, `/notes`, `/recurringExpenses`, `/quickPresets`).
2. A subcollection record cannot be created or modified unless the parent `/users/{userId}` workspace document exists and belongs to `request.auth.uid`.
3. `request.auth != null` and `request.auth.token.email_verified == true` are mandatory for all authenticated operations.
4. `ownerId` must equal `request.auth.uid` on create and remain strictly immutable on update (`incoming().ownerId == existing().ownerId`).
5. `createdAt` must equal `request.time` on create and remain immutable on update (`incoming().createdAt == existing().createdAt`). `updatedAt` must equal `request.time` on both create and update.
6. Every string and array field has strict length/size bounds (`is string && size <= MAX`, `is list && size <= MAX`). PII (`email`, `displayName`) is isolated in `/users/{userId}/private/profile`.
7. Document IDs are validated via `isValidId(id)` (`^[a-zA-Z0-9_-]+$`, max 128 chars) on single-document operations (`get`, `create`, `update`, `delete`), never on `list`.
8. `allow list` validates `isOwner(userId) && resource.data.ownerId == request.auth.uid` directly in the rules.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Write**: Writing `/users/userA/expenses/exp1` with `auth == null`.
2. **Unverified Email Write**: Writing `/users/userA/expenses/exp1` with `email_verified: false`.
3. **Cross-User Read/List**: User B listing `/users/userA/expenses` or reading `/users/userA/private/profile`.
4. **Owner Spoofing on Create**: User A creating `/users/userA/expenses/exp1` with `ownerId: "userB"`.
5. **Owner Hijacking on Update**: User A updating `ownerId` from `"userA"` to `"userB"`.
6. **Shadow / Ghost Field Injection**: Creating/updating an expense with extra field `isAdmin: true`.
7. **Missing Required Field**: Creating a shopping item without `name` or `checked`.
8. **Invalid Enum / Value Poisoning**: Creating an expense with `category: "InvalidCat"` or `amount: -50` or `description` > 160 chars.
9. **ID Poisoning**: Creating `/users/userA/notes/../../../etc/passwd` or 500-char ID.
10. **Client Timestamp Forgery**: Creating a document with `createdAt: Timestamp(2020-01-01)` instead of `serverTimestamp()`.
11. **Immutable `createdAt` Mutation**: Updating `createdAt` on an existing reminder.
12. **Unbounded Array / Base64 Media Overflow**: Creating a note with `checklist.size() == 101` or `content.size() > 20000`.
