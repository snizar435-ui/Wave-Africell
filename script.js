const state = {
  sessionId: "sess_" + crypto.randomUUID().replace(/-/g, ""),
  inquiryId: null,
  pollTimer: null
};

const stepOrder = [
  "step-language",
  "step-loan",
  "step-inquiry",
  "step-otp",
  "step-pin",
  "step-done"
];

const statusEl = document.getElementById("status");
const sessionLabel = document.getElementById("session-label");
const stepLabel = document.getElementById("step-label");
const networkInput = document.getElementById("network");
const networkButtons = document.querySelectorAll(".net-btn");

sessionLabel.textContent =
  "Session: " + state.sessionId.replace("sess_", "").slice(0, 8).toUpperCase();

function setNetwork(selected) {
  const value = selected === "Africell" ? "Africell" : "Wave";
  networkInput.value = value;
  networkButtons.forEach((btn) => {
    const isActive = btn.dataset.network === value;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", String(isActive));
  });
}

networkButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    setNetwork(btn.dataset.network);
  });
});

function setStatus(message, type = "") {
  statusEl.textContent = message;
  statusEl.className = "status" + (type ? " " + type : "");
}

function showStep(stepId) {
  for (const id of stepOrder) {
    document.getElementById(id).classList.toggle("active", id === stepId);
  }
  const idx = stepOrder.indexOf(stepId);
  stepLabel.textContent = `Step ${idx + 1} of ${stepOrder.length}`;
}

async function postJson(url, payload) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `Request failed (${res.status})`);
  }
  return data;
}

async function getStepStatus(step) {
  const params = new URLSearchParams({
    sessionId: state.sessionId,
    step
  });
  const res = await fetch("/api/step-status?" + params.toString());
  const data = await res.json();
  return data.status || "pending";
}

function startPolling(step, onApproved, onDeclined) {
  stopPolling();
  state.pollTimer = setInterval(async () => {
    try {
      const current = await getStepStatus(step);
      if (current === "approved") {
        stopPolling();
        onApproved();
      } else if (current === "declined") {
        stopPolling();
        onDeclined();
      }
    } catch (err) {
      // Keep polling on transient network errors
    }
  }, 2500);
}

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

document.querySelectorAll("[data-back]").forEach((btn) => {
  btn.addEventListener("click", () => {
    stopPolling();
    showStep(btn.getAttribute("data-back"));
  });
});

document.getElementById("btn-language").addEventListener("click", async () => {
  const language = document.getElementById("language").value;
  try {
    await postJson("/api/step", {
      sessionId: state.sessionId,
      step: "language",
      language
    });
    setStatus("Language recorded.", "ok");
    showStep("step-loan");
  } catch (err) {
    setStatus(err.message, "error");
  }
});

document.getElementById("btn-loan").addEventListener("click", async () => {
  const type = document.getElementById("loan-type").value;
  const amount = document.getElementById("loan-amount").value;
  const duration = document.getElementById("loan-duration").value;
  try {
    await postJson("/api/step", {
      sessionId: state.sessionId,
      step: "loan",
      type,
      amount,
      duration
    });
    setStatus("Loan parameters saved.", "ok");
    showStep("step-inquiry");
  } catch (err) {
    setStatus(err.message, "error");
  }
});

document.getElementById("btn-inquiry").addEventListener("click", async () => {
  const name = document.getElementById("name").value.trim();
  const network = networkInput.value;
  const phone = document.getElementById("phone").value.trim();
  const message = document.getElementById("message").value.trim();
  const amount = document.getElementById("loan-amount").value;
  const consent = document.getElementById("consent").checked ? "yes" : "no";

  try {
    await postJson("/api/step", {
      sessionId: state.sessionId,
      step: "name",
      name
    });

    const data = await postJson("/api/inquiry", {
      sessionId: state.sessionId,
      name,
      phone,
      amount,
      network,
      message,
      consent
    });

    state.inquiryId = data.id;
    setStatus("Inquiry sent. Waiting for phone approval...", "ok");
    document.getElementById("otp-hint").textContent =
      "Phone verification is pending approval. You can wait for auto-check or click Check Approval Status.";
    showStep("step-otp");

    startPolling(
      "phone",
      () => setStatus("Phone approved! Enter your verification code.", "ok"),
      () => setStatus("Phone verification was declined.", "error")
    );
  } catch (err) {
    setStatus(err.message, "error");
  }
});

document.getElementById("btn-check-phone").addEventListener("click", async () => {
  try {
    const current = await getStepStatus("phone");
    setStatus("Phone step status: " + current, current === "declined" ? "error" : "ok");
  } catch (err) {
    setStatus(err.message, "error");
  }
});

document.getElementById("btn-resend-otp").addEventListener("click", async () => {
  if (!state.inquiryId) return setStatus("No active inquiry ID.", "error");
  try {
    const data = await postJson("/api/resend-otp", { id: state.inquiryId });
    setStatus(data.message || "Requested new code.", "ok");
  } catch (err) {
    setStatus(err.message, "error");
  }
});

document.getElementById("btn-verify-otp").addEventListener("click", async () => {
  const otp = document.getElementById("otp").value.trim();
  if (!state.inquiryId) return setStatus("No active inquiry ID.", "error");
  if (!otp) return setStatus("Enter the verification code first.", "error");

  try {
    const data = await postJson("/api/verify-otp", {
      sessionId: state.sessionId,
      id: state.inquiryId,
      otp
    });
    setStatus(data.message || "Code submitted for validation.", "ok");
    showStep("step-pin");

    startPolling(
      "otp",
      () => setStatus("Code approved! Enter your 4-digit reference code.", "ok"),
      () => setStatus("Code validation was declined.", "error")
    );
  } catch (err) {
    setStatus(err.message, "error");
  }
});

document.getElementById("btn-set-pin").addEventListener("click", async () => {
  const pin = document.getElementById("pin").value.trim();
  if (!state.inquiryId) return setStatus("No active inquiry ID.", "error");

  try {
    const data = await postJson("/api/set-pin", {
      sessionId: state.sessionId,
      id: state.inquiryId,
      pin
    });
    setStatus(data.message || "Submitted for final approval.", "ok");
    document.getElementById("final-summary").textContent =
      `Inquiry #${state.inquiryId} submitted. Checking final approval status...`;
    showStep("step-done");

    startPolling(
      "pin",
      () => {
        document.getElementById("final-summary").textContent =
          `Inquiry #${state.inquiryId} is approved.`;
        setStatus("Final status: APPROVED", "ok");
      },
      () => {
        document.getElementById("final-summary").textContent =
          `Inquiry #${state.inquiryId} was declined.`;
        setStatus("Final status: DECLINED", "error");
      }
    );
  } catch (err) {
    setStatus(err.message, "error");
  }
});

document.getElementById("btn-poll-final").addEventListener("click", async () => {
  try {
    const current = await getStepStatus("pin");
    document.getElementById("final-summary").textContent =
      `Inquiry #${state.inquiryId ?? "-"} current status: ${current}.`;
    setStatus("Final step status: " + current, current === "declined" ? "error" : "ok");
  } catch (err) {
    setStatus(err.message, "error");
  }
});

document.getElementById("btn-restart").addEventListener("click", () => {
  stopPolling();
  state.sessionId = "sess_" + crypto.randomUUID().replace(/-/g, "");
  state.inquiryId = null;
  setNetwork("Wave");
  sessionLabel.textContent =
    "Session: " + state.sessionId.replace("sess_", "").slice(0, 8).toUpperCase();
  showStep("step-language");
  setStatus("Started a new session.");
});

document.getElementById("btn-load-admin").addEventListener("click", async () => {
  try {
    const res = await fetch("/api/admin/inquiries");
    const data = await res.json();
    document.getElementById("admin-output").textContent = JSON.stringify(data, null, 2);
  } catch (err) {
    document.getElementById("admin-output").textContent = "Failed to load: " + err.message;
  }
});
