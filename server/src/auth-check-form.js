const form = document.querySelector("form");
const status = document.querySelector('[role="status"]');
const buttons = form.querySelectorAll("button");
const signInButton = form.querySelector("#sign-in");
const password = form.elements.namedItem("password");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const signingIn = event.submitter === signInButton;
  const failureMessage = signingIn ? "Could not sign in." : "Could not check credentials.";
  buttons.forEach((button) => { button.disabled = true; });
  status.textContent = signingIn ? "Signing in…" : "Checking credentials…";
  const body = JSON.stringify(Object.fromEntries(new FormData(form)));
  password.value = "";

  try {
    const response = await fetch(signingIn ? "/auth/sign-in" : "/auth/check", {
      method: "POST",
      mode: "same-origin",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body,
    });
    if (signingIn && response.status === 204) {
      window.location.assign("/auth/signed-in");
      return;
    }
    if (signingIn && response.status === 401) {
      status.textContent = "Username, email, or password is incorrect.";
      return;
    }
    if (!response.ok) {
      status.textContent = failureMessage;
      return;
    }

    const result = await response.json();
    status.textContent = result.verified
      ? "Credentials verified."
      : "Username, email, or password is incorrect.";
  } catch {
    status.textContent = failureMessage;
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
  }
});

buttons.forEach((button) => { button.disabled = false; });
