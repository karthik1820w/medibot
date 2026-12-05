'use strict';
// Decide whether a signed-in caller's token still matches their live account record.
// Tokens (and their role claim) live up to 1 h, so a demoted or suspended user must be caught here.
function accountProblem(tokenRole, userDoc) {
  if (!userDoc) return 'no-profile';
  if (userDoc.status !== 'active') return 'inactive';
  if (userDoc.role !== tokenRole) return 'stale-role';
  return null;
}
module.exports = { accountProblem };
