const form = document.querySelector("form");
const status = document.querySelector('[role="status"]');
const button = form.querySelector("button");
const password = form.elements.namedItem("password");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  button.disabled = true;
  status.textContent = "Checking credentials…";
  const body = JSON.stringify(Object.fromEntries(new FormData(form)));
  password.value = "";

  try {
    const response = await fetch("/auth/check", {
      method: "POST",
      mode: "same-origin",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body,
    });
    if (!response.ok) {
      status.textContent = "Could not check credentials.";
      return;
    }

    const result = await response.json();
    status.textContent = result.verified
      ? "Credentials verified."
      : "Username, email, or password is incorrect.";
  } catch {
    status.textContent = "Could not check credentials.";
  } finally {
    button.disabled = false;
  }
});

button.disabled = false;
