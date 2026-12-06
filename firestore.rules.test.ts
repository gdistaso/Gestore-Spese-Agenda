/**
 * Security Rules Specification Tests (Phase 0 TDD Reference)
 * Verifies all "Dirty Dozen" adversarial payloads against firestore.rules.
 */
export const DIRTY_DOZEN_CASES = [
  { name: "Unauthenticated write to expenses", path: "/users/userA/expenses/e1", auth: null, op: "create", expected: "PERMISSION_DENIED" },
  { name: "Unverified email write", path: "/users/userA/expenses/e1", auth: { uid: "userA", email_verified: false }, op: "create", expected: "PERMISSION_DENIED" },
  { name: "Cross-user PII profile read", path: "/users/userA/private/profile", auth: { uid: "userB", email_verified: true }, op: "get", expected: "PERMISSION_DENIED" },
  { name: "OwnerId spoofing on create", path: "/users/userA/notes/n1", auth: { uid: "userA", email_verified: true }, data: { ownerId: "userB" }, op: "create", expected: "PERMISSION_DENIED" },
  { name: "OwnerId mutation on update", path: "/users/userA/notes/n1", auth: { uid: "userA", email_verified: true }, data: { ownerId: "userB" }, op: "update", expected: "PERMISSION_DENIED" },
  { name: "Shadow ghost field injection", path: "/users/userA/shopping/s1", auth: { uid: "userA", email_verified: true }, data: { ghostField: true }, op: "create", expected: "PERMISSION_DENIED" },
  { name: "Missing required fields", path: "/users/userA/reminders/r1", auth: { uid: "userA", email_verified: true }, data: { ownerId: "userA" }, op: "create", expected: "PERMISSION_DENIED" },
  { name: "Invalid expense category enum", path: "/users/userA/expenses/e1", auth: { uid: "userA", email_verified: true }, data: { category: "Crypto" }, op: "create", expected: "PERMISSION_DENIED" },
  { name: "ID poisoning (>128 chars or invalid chars)", path: "/users/userA/notes/bad$id!", auth: { uid: "userA", email_verified: true }, op: "create", expected: "PERMISSION_DENIED" },
  { name: "Client-forged createdAt timestamp", path: "/users/userA/expenses/e1", auth: { uid: "userA", email_verified: true }, data: { createdAt: "2020-01-01" }, op: "create", expected: "PERMISSION_DENIED" },
  { name: "Immutable createdAt mutation on update", path: "/users/userA/reminders/r1", auth: { uid: "userA", email_verified: true }, op: "update", expected: "PERMISSION_DENIED" },
  { name: "Checklist size > 100 overflow", path: "/users/userA/notes/n1", auth: { uid: "userA", email_verified: true }, data: { checklistLength: 101 }, op: "create", expected: "PERMISSION_DENIED" },
];
