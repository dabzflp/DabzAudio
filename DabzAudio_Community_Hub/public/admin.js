/**
 * The public blog publisher has moved to Creator Access.
 * This file stays so an older cached admin page cannot keep posting.
 */
const status = document.getElementById("status");
if (status) status.textContent = "Blog publishing has moved to Creator Access.";
for (const id of ["publish", "upload", "token"]) {
  const control = document.getElementById(id);
  if (control) control.disabled = true;
}
