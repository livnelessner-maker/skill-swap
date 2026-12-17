const skills = [];

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const state = {
  category: "All",
  query: "",
  view: "offered",
  sort: "recent",
  profile: readStorage("loop-profile", null),
  saved: new Set(readStorage("loop-saved", [])),
  incomingSwaps: [],
  outgoingSwaps: [],
  activeSkill: null
};

const firebaseConfig = window.LOOP_FIREBASE_CONFIG || {};
const firebaseReady = Boolean(window.firebase &&
  firebaseConfig.apiKey &&
  firebaseConfig.authDomain &&
  firebaseConfig.projectId &&
  firebaseConfig.appId);
const auth = firebaseReady
  ? (firebase.apps.length ? firebase.app() : firebase.initializeApp(firebaseConfig)).auth()
  : null;
const db = auth && typeof firebase.firestore === "function" ? firebase.firestore() : null;
let unsubscribeSkills = null;
let unsubscribeLegacySkills = null;
let unsubscribeName = null;
let privateName = null;
let nameReady = false;
let legacySkills = [];
let localLegacySkills = [];
let editingLegacy = null;
let acceptedNames = new Map();
let nameListeners = new Map();
let unsubscribeSwaps = [];
let unsubscribeChat = null;
let activeChat = null;
const removingSwaps = new Set();
let chatSending = false;
let chatReady = false;
let unsubscribeSchedule = null;
let activeSchedule = null;
let calendarEntries = [];
let calendarDate = null;
let scheduleReady = false;
let scheduleCalendarReady = false;
let scheduleRecurringReady = {};
let scheduleRecurring = {};
let unsubscribeScheduleRecurring = [];
let scheduleGeneration = 0;
let scheduleReconciling = false;
let unsubscribeRecurring = null;
let recurringEntries = [];
let recurringReady = false;
let authGeneration = 0;
let listingsStatus = "signed-out";
let swapsStatus = "signed-out";
let authMode = "signin";

function readStorage(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

async function loadLocalLegacySkills(user, generation) {
  let localSkills;
  try {
    localSkills = JSON.parse(localStorage.getItem("loop-user-skills") || "[]");
    if (!Array.isArray(localSkills)) throw new Error("Local listings are not an array.");
  } catch (error) {
    console.error("Could not read local listings for migration:", error);
    showToast("Could not read older local listings. Your browser data was not changed.");
    return;
  }
  try {
    const remaining = [];
    for (const item of localSkills.filter(skill => skill.ownerId === user.uid && skill.id)) {
      const marker = await db.collection("users").doc(user.uid).collection("migratedSkills").doc(item.id).get();
      if (generation !== authGeneration) return;
      if (!marker.exists) remaining.push({ ...item, type: item.type || "offered", source: "local" });
    }
    localLegacySkills = remaining;
    renderLegacySkills();
  } catch (error) {
    console.error("Could not load older local listings:", error);
    if (generation === authGeneration) {
      $("#legacy-status").textContent = "Could not check older local listings. Your browser data is safe; please reload.";
    }
  }
}

function getInitials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2700);
}

function filteredSkills() {
  let results = skills.filter(item => {
    const inCategory = state.category === "All" || item.category === state.category;
    const inView = state.view !== "offered" && state.view !== "wanted" || item.type === state.view;
    const searchable = `${item.skill} ${item.description} ${item.wants || ""} ${item.category} ${item.name} ${item.location || ""}`.toLowerCase();
    return inCategory && inView && searchable.includes(state.query.toLowerCase());
  });

  if (state.view === "saved") results = results.filter(item => state.saved.has(item.id));
  if (state.sort === "alphabetical") results.sort((a, b) => a.skill.localeCompare(b.skill));
  if (state.sort === "recent") results.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  return results;
}

function skillCard(item) {
  const saved = state.saved.has(item.id);
  const isOwned = item.ownerId === auth?.currentUser?.uid;
  const isWanted = item.type === "wanted";
  const visibleName = acceptedNames.get(item.ownerId) || item.name;
  return `
    <article class="skill-card">
      <div class="card-top">
        <div class="card-person">
          <span class="avatar card-avatar" style="background:#537864">${escapeHtml(item.initials)}</span>
          <div>
            <div class="person-name">${escapeHtml(visibleName)}</div>
            <div class="person-meta">${escapeHtml(item.location || item.neighborhood)}</div>
          </div>
        </div>
        <button class="save-button ${saved ? "saved" : ""}" data-save="${escapeHtml(item.id)}" aria-label="${saved ? "Remove" : "Save"} ${escapeHtml(item.skill)}">
          <svg viewBox="0 0 24 24"><path d="M6 3.5h12v17l-6-4-6 4z"/></svg>
        </button>
      </div>
      <div class="teaches-label"><span>${isWanted ? "WANTS TO LEARN" : "CAN TEACH"}</span><span class="category-tag">${escapeHtml(item.category)}</span></div>
      <h3>${escapeHtml(item.skill)}</h3>
      <p class="skill-description">${escapeHtml(item.description)}</p>
      ${item.wants ? `<div class="wants-box">
        <svg viewBox="0 0 24 24"><path d="M5 8h13l-4-4m5 12H6l4 4"/></svg>
        <div><span>${isWanted ? "CAN OFFER IN EXCHANGE" : "WOULD LOVE TO LEARN"}</span><strong>${escapeHtml(item.wants)}</strong></div>
      </div>` : ""}
      <div class="card-footer">
        <div class="rating"><span>${isOwned ? "Your listing" : "New to Loop"}</span></div>
        ${isOwned
          ? `<button class="swap-button remove-skill-button" data-remove-skill="${escapeHtml(item.id)}">Remove listing</button>`
          : `<button class="swap-button" data-swap="${escapeHtml(item.id)}">${isWanted ? "Offer to teach" : "Propose a swap"}</button>`}
      </div>
    </article>`;
}

function swapRow(swap) {
  const incoming = swap.recipientId === auth?.currentUser?.uid;
  const deleting = swap.status === "deleting";
  const requester = swap.removalRequestedBy;
  const mine = requester === auth?.currentUser?.uid;
  const otherId = incoming ? swap.senderId : swap.recipientId;
  const otherName = swap.status === "accepted" && acceptedNames.get(otherId) || (incoming ? swap.senderName : swap.recipientName);
  const date = swap.createdAt?.toDate();
  const dateText = date ? ` · ${escapeHtml(date.toLocaleDateString(undefined, { month: "short", day: "numeric" }))}` : "";
  return `
    <article class="swap-row">
      <span class="avatar card-avatar" style="background:#537864">${escapeHtml(getInitials(otherName))}</span>
      <div class="swap-row-content">
        <h3>${escapeHtml(swap.skillName)} with ${escapeHtml(otherName)}</h3>
        <p>${incoming ? "Received" : "Sent"}${dateText} · ${incoming ? escapeHtml(otherName) : "You"} offered <strong>${escapeHtml(swap.offer)}</strong></p>
        ${swap.message ? `<p class="swap-message">${escapeHtml(swap.message)}</p>` : ""}
      </div>
      <span class="status-pill ${swap.status === "accepted" ? "accepted" : ""}">${escapeHtml(swap.status)}</span>
      ${incoming && swap.status === "pending" ? `<div class="swap-actions"><button class="outline-button confirm-button" data-swap-response="${escapeHtml(swap.id)}" data-response="accepted">Accept</button><button class="outline-button confirm-button" data-swap-response="${escapeHtml(swap.id)}" data-response="declined">Decline</button></div>` : ""}
      ${!deleting ? `<button class="outline-button confirm-button swap-chat-button" data-open-chat="${escapeHtml(swap.id)}">Open chat</button>` : ""}
      ${swap.status === "accepted" ? `<button class="outline-button confirm-button" data-open-schedule="${escapeHtml(swap.id)}">Schedule</button>` : ""}
      ${deleting
        ? `<div class="swap-actions"><span>Removal approved. Cleanup must finish before this swap disappears.</span><button class="outline-button confirm-button" data-removal="${escapeHtml(swap.id)}" data-removal-action="retry" ${removingSwaps.has(swap.id) ? "disabled" : ""}>${removingSwaps.has(swap.id) ? "Removing..." : "Finish removal"}</button></div>`
        : requester
          ? mine
            ? `<div class="swap-actions"><span>Waiting for removal approval</span><button class="outline-button confirm-button" data-removal="${escapeHtml(swap.id)}" data-removal-action="cancel">Cancel request</button></div>`
            : `<div class="swap-actions"><span>Removal requested</span><button class="outline-button confirm-button" data-removal="${escapeHtml(swap.id)}" data-removal-action="approve">Approve removal</button><button class="outline-button confirm-button" data-removal="${escapeHtml(swap.id)}" data-removal-action="decline">Decline removal</button></div>`
          : `<button class="outline-button confirm-button" data-removal="${escapeHtml(swap.id)}" data-removal-action="request">Request removal</button>`}
    </article>`;
}

function render() {
  const grid = $("#cards-grid");
  const contentSection = $(".content-section");
  const isSwaps = state.view === "swaps";
  $(".how-it-works").hidden = isSwaps;
  $("#filter-row").hidden = isSwaps;
  $("#offer-button").hidden = isSwaps;
  $("#add-skill-label").textContent = state.view === "wanted" ? "Request a skill" : "Offer a skill";
  $("#explore-header .section-kicker").textContent = isSwaps ? "YOUR EXCHANGES" : state.view === "saved" ? "YOUR SHORTLIST" : "FIND YOUR PEOPLE";
  $("#explore-header h2").childNodes[0].textContent = isSwaps
    ? "Your chats "
    : state.view === "saved"
      ? "Saved skills "
      : state.view === "wanted"
        ? "Skills people want "
        : "Skills people offer ";

  if (isSwaps) {
    grid.className = "swaps-list";
    const allSwaps = [...state.incomingSwaps, ...state.outgoingSwaps]
      .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
    if (swapsStatus === "signed-out") {
      grid.innerHTML = `<div class="empty-state"><h3>Sign in to see swaps</h3><button class="primary-button" id="sign-in-swaps">Sign in</button></div>`;
    } else if (swapsStatus === "loading") {
      grid.innerHTML = `<div class="empty-state"><h3>Loading swaps...</h3></div>`;
    } else if (swapsStatus === "error") {
      grid.innerHTML = `<div class="empty-state"><h3>Could not load swaps</h3><p>Check your connection and Firestore rules, then reload the page.</p></div>`;
    } else {
      grid.innerHTML = allSwaps.length
        ? allSwaps.map(swapRow).join("")
        : `<div class="empty-state"><div class="empty-icon">↝</div><h3>Your first swap starts here</h3><p>Explore skills and propose an exchange with someone nearby.</p><button class="primary-button" id="explore-again">Explore skills</button></div>`;
    }
    $("#result-count").textContent = swapsStatus === "ready" && allSwaps.length ? `(${allSwaps.length})` : "";
    $("#empty-state").hidden = true;
  } else {
    const results = filteredSkills();
    grid.className = "cards-grid";
    grid.innerHTML = results.map(skillCard).join("");
    $("#result-count").textContent = `(${results.length})`;
    $("#empty-state").hidden = results.length > 0;
    if (!results.length && listingsStatus !== "ready") {
      $("#empty-state h3").textContent = listingsStatus === "loading" ? "Loading skills..." : listingsStatus === "signed-out" ? "Sign in to see skills" : "Could not load skills";
      $("#empty-state p").textContent = listingsStatus === "loading" ? "Connecting to shared listings." : listingsStatus === "signed-out" ? "Listings are visible to signed-in users." : "Check your connection and Firestore setup, then reload the page.";
      $("#clear-search").hidden = listingsStatus !== "signed-out";
      $("#clear-search").textContent = "Sign in";
    } else if (!results.length && !state.query && state.category === "All") {
      $("#clear-search").hidden = false;
      $("#empty-state h3").textContent = state.view === "saved"
        ? "No saved skills yet"
        : state.view === "wanted"
          ? "No skill requests yet"
          : "Be the first to offer a skill";
      $("#empty-state p").textContent = state.view === "saved"
        ? "Save a skill to find it here later."
        : state.view === "wanted"
          ? "Post a request for a skill you would like to learn."
          : "Share what you know and start your local skill-swapping community.";
      $("#clear-search").textContent = state.view === "saved" ? "Explore skills" : state.view === "wanted" ? "Request a skill" : "Offer a skill";
    } else {
      $("#clear-search").hidden = false;
      $("#empty-state h3").textContent = "No matches yet";
      $("#empty-state p").textContent = "Try another skill or explore a different category.";
      $("#clear-search").textContent = "Clear filters";
    }
  }

  contentSection.setAttribute("data-view", state.view);
  $("#swap-count").textContent = [...state.incomingSwaps, ...state.outgoingSwaps]
    .filter(swap => swap.status === "pending" && swap.recipientId === auth?.currentUser?.uid
      || swap.removalRequestedBy && swap.removalRequestedBy !== auth?.currentUser?.uid && swap.status !== "deleting").length;
  $$(".nav-link").forEach(button => button.classList.toggle("active", button.dataset.view === state.view));
  $$(".filter-chip").forEach(button => button.classList.toggle("active", button.dataset.category === state.category));
  bindRenderedActions();
  if (activeChat) {
    const updated = [...state.incomingSwaps, ...state.outgoingSwaps].find(item => item.id === activeChat.id);
    if (!updated || updated.status === "deleting") {
      if ($("#chat-dialog").open) $("#chat-dialog").close();
    } else {
      activeChat = updated;
    }
  }
  if (activeSchedule) {
    const updated = [...state.incomingSwaps, ...state.outgoingSwaps].find(item => item.id === activeSchedule.id);
    if (!updated || updated.status !== "accepted") {
      if ($("#schedule-dialog").open) $("#schedule-dialog").close();
    } else {
      activeSchedule = updated;
      updateScheduleReadiness();
    }
  }
}

function bindRenderedActions() {
  $$("[data-save]").forEach(button => button.addEventListener("click", () => {
    const id = button.dataset.save;
    if (state.saved.has(id)) {
      state.saved.delete(id);
      showToast("Removed from saved skills");
    } else {
      state.saved.add(id);
      showToast("Skill saved for later");
    }
    writeStorage("loop-saved", [...state.saved]);
    render();
  }));
  $$("[data-swap]").forEach(button => button.addEventListener("click", () => openSwap(button.dataset.swap)));
  $$("[data-remove-skill]").forEach(button => button.addEventListener("click", async () => {
    const index = skills.findIndex(item => item.id === button.dataset.removeSkill && item.ownerId === auth?.currentUser?.uid);
    if (index === -1 || !db) return;
    button.disabled = true;
    try {
      await db.collection("publicSkills").doc(button.dataset.removeSkill).delete();
      showToast("Listing removed");
    } catch (error) {
      console.error("Could not remove listing:", error);
      showToast("Could not remove listing. Please try again.");
      button.disabled = false;
    }
  }));
  $$("[data-swap-response]").forEach(button => button.addEventListener("click", async () => {
    const swap = state.incomingSwaps.find(item => item.id === button.dataset.swapResponse && item.recipientId === auth?.currentUser?.uid);
    if (!swap || swap.status !== "pending" || !db) return;
    if (button.dataset.response === "accepted" && !privateName) {
      showToast("Add your first and last name in your profile before accepting.");
      return;
    }
    button.disabled = true;
    try {
      await db.collection("swaps").doc(swap.id).update({ status: button.dataset.response });
      showToast(`Swap ${button.dataset.response}`);
    } catch (error) {
      console.error("Could not respond to swap:", error);
      showToast("Could not update the swap. Please try again.");
      button.disabled = false;
    }
  }));
  $$("[data-open-chat]").forEach(button => button.addEventListener("click", () => openChat(button.dataset.openChat)));
  $$("[data-open-schedule]").forEach(button => button.addEventListener("click", () => openSchedule(button.dataset.openSchedule)));
  $$("[data-removal]").forEach(button => button.addEventListener("click", () => handleRemoval(button)));
  $("#explore-again")?.addEventListener("click", () => setView("offered"));
  $("#sign-in-swaps")?.addEventListener("click", openAuth);
}

async function finishRemoval(swapId) {
  if (removingSwaps.has(swapId)) return;
  const user = auth?.currentUser;
  if (!user || !db) throw new Error("Sign in to finish removal.");
  removingSwaps.add(swapId);
  render();
  try {
    const ref = db.collection("swaps").doc(swapId);
    for (const name of ["messages", "availability", "calendar"]) {
      while (true) {
        if (auth?.currentUser?.uid !== user.uid) throw new Error("Sign in again to finish removal.");
        const snapshot = await ref.collection(name).limit(10).get({ source: "server" });
        if (snapshot.empty) break;
        const batch = db.batch();
        snapshot.docs.forEach(doc => batch.delete(doc.ref));
        await batch.commit();
      }
    }
    await db.runTransaction(async transaction => {
      const current = await transaction.get(ref);
      if (!current.exists) return;
      if (current.data().status !== "deleting") throw new Error("Removal has not been approved.");
      transaction.delete(ref);
    });
    showToast("Swap and stored chat removed");
  } finally {
    removingSwaps.delete(swapId);
    render();
  }
}

async function handleRemoval(button) {
  const user = auth?.currentUser;
  const swapId = button.dataset.removal;
  const action = button.dataset.removalAction;
  if (!user || !db) return;
  if (action === "approve" && !window.confirm("Permanently remove this swap, its messages, and its shared calendar? This cannot be undone.")) return;
  button.disabled = true;
  try {
    if (action !== "retry") {
      const ref = db.collection("swaps").doc(swapId);
      await db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists) throw new Error("This swap no longer exists.");
        const swap = snapshot.data();
        if (swap.senderId !== user.uid && swap.recipientId !== user.uid) throw new Error("You are not a participant.");
        if (action === "request") {
          if (swap.status === "deleting" || swap.removalRequestedBy) throw new Error("A removal request already exists.");
          transaction.update(ref, { removalRequestedBy: user.uid });
        } else if (action === "cancel") {
          if (swap.status === "deleting" || swap.removalRequestedBy !== user.uid) throw new Error("The removal request has changed.");
          transaction.update(ref, { removalRequestedBy: null });
        } else {
          if (swap.status === "deleting" || !swap.removalRequestedBy || swap.removalRequestedBy === user.uid) {
            throw new Error("The removal request has changed.");
          }
          transaction.update(ref, action === "approve" ? { status: "deleting" } : { removalRequestedBy: null });
        }
      });
    }
    if (action === "approve" || action === "retry") {
      await finishRemoval(swapId);
    } else {
      showToast(action === "request" ? "Removal requested" : action === "decline" ? "Removal declined" : "Removal request cancelled");
    }
  } catch (error) {
    console.error("Could not update swap removal:", error);
    showToast(action === "approve" || action === "retry"
      ? "Removal incomplete. Open Chat and select Finish removal to retry."
      : "Could not update the removal request. Please try again.");
    button.disabled = false;
  }
}

function updateProfileUI() {
  const user = auth?.currentUser;
  const displayName = user?.displayName || user?.email?.split("@")[0] || "Sign in";
  $("#header-avatar").textContent = user ? getInitials(displayName) : "↳";
  $("#header-name").textContent = user ? displayName : "Sign in";
  $("#profile-button").setAttribute("aria-label", user ? `Open ${displayName}'s profile` : "Sign in");
  $("#account-avatar").textContent = user ? getInitials(displayName) : "↳";
  $("#account-name").textContent = user ? displayName : "Your account";
  $("#account-email").textContent = user?.email || "Signed in with Firebase";
}

function renderLegacySkills() {
  const list = $("#legacy-list");
  list.replaceChildren();
  const items = [...legacySkills, ...localLegacySkills.filter(item => !legacySkills.some(old => old.id === item.id))];
  if (!items.length) {
    const text = document.createElement("p");
    text.className = "schedule-help";
    text.textContent = "No older listings to update.";
    list.append(text);
  }
  for (const item of items) {
    const row = document.createElement("div");
    row.className = "availability-slot";
    const text = document.createElement("span");
    text.textContent = `${item.skill} (${item.type === "wanted" ? "wanted" : "offered"})`;
    const button = document.createElement("button");
    button.className = "outline-button";
    button.type = "button";
    button.textContent = "Update";
    button.addEventListener("click", () => {
      if (!privateName) {
        $("#legacy-status").textContent = "Save your first and last name before updating a listing.";
        return;
      }
      editingLegacy = item;
      const form = item.type === "wanted" ? $("#wanted-form") : $("#offer-form");
      form.reset();
      form.elements.skill.value = item.skill;
      form.elements.description.value = item.description;
      form.elements.category.value = item.category;
      updateLocationFields(form);
      $("#profile-dialog").close();
      form.closest("dialog").showModal();
    });
    row.append(text, button);
    list.append(row);
  }
}

$("#name-form").addEventListener("submit", async event => {
  event.preventDefault();
  const user = auth?.currentUser;
  if (!user || !db || !nameReady) {
    $("#name-status").textContent = "Wait for your profile to load and try again.";
    return;
  }
  const firstName = event.currentTarget.elements.firstName.value.trim();
  const lastName = event.currentTarget.elements.lastName.value.trim();
  if (!firstName || !lastName) {
    $("#name-status").textContent = "Enter both your first and last name.";
    return;
  }
  const button = $("#name-form button");
  button.disabled = true;
  try {
    await db.collection("users").doc(user.uid).collection("settings").doc("name").set({ firstName, lastName });
    $("#name-status").textContent = "Name saved.";
  } catch (error) {
    console.error("Could not save name:", error);
    $("#name-status").textContent = "Could not save your name. Please try again.";
  } finally {
    button.disabled = !nameReady;
  }
});

function watchAcceptedNames() {
  const user = auth?.currentUser;
  if (!user || !db) return;
  const accepted = [...state.incomingSwaps, ...state.outgoingSwaps].filter(swap => swap.status === "accepted");
  for (const [otherId, record] of nameListeners) {
    if (accepted.some(swap => swap.id === record.swapId)) continue;
    if (record.unsubscribe) record.unsubscribe();
    nameListeners.delete(otherId);
    acceptedNames.delete(otherId);
  }
  for (const swap of accepted) {
    const otherId = swap.senderId === user.uid ? swap.recipientId : swap.senderId;
    if (nameListeners.has(otherId)) continue;
    const generation = authGeneration;
    const record = { unsubscribe: null, swapId: swap.id };
    nameListeners.set(otherId, record);
    db.collection("users").doc(otherId).collection("recurringAccess").doc(user.uid).set({ swapId: swap.id })
      .then(() => {
        if (generation !== authGeneration || nameListeners.get(otherId) !== record) return;
        record.unsubscribe = db.collection("users").doc(otherId).collection("settings").doc("name").onSnapshot(snapshot => {
          if (generation !== authGeneration || nameListeners.get(otherId) !== record) return;
          if (snapshot.exists) {
            const name = snapshot.data();
            acceptedNames.set(otherId, `${name.firstName} ${name.lastName}`);
          } else {
            acceptedNames.delete(otherId);
          }
          if (activeChat && activeChat.status === "accepted"
            && (activeChat.senderId === otherId || activeChat.recipientId === otherId)) {
            $("#chat-title").textContent = `Chat with ${acceptedNames.get(otherId) || (activeChat.senderId === otherId ? activeChat.senderName : activeChat.recipientName)}`;
          }
          render();
        }, error => {
          if (generation !== authGeneration || nameListeners.get(otherId) !== record) return;
          acceptedNames.delete(otherId);
          console.error("Could not load accepted participant's name:", error);
          showToast("Could not load the other person's full name.");
          render();
        });
      })
      .catch(error => {
        if (generation !== authGeneration || nameListeners.get(otherId) !== record) return;
        console.error("Could not access accepted participant's name:", error);
        nameListeners.delete(otherId);
        showToast("Could not load the other person's full name.");
      });
  }
}

function setView(view) {
  state.view = view;
  render();
  $(".content-section").scrollIntoView({ behavior: "smooth", block: "start" });
}

function openSwap(id) {
  if (!auth?.currentUser) {
    openAuth();
    return;
  }
  if (!privateName) {
    showToast("Add your first and last name in your profile before sending a request.");
    return;
  }
  state.activeSkill = skills.find(item => item.id === id);
  if (!state.activeSkill || state.activeSkill.ownerId === auth.currentUser.uid) return;
  const item = state.activeSkill;
  const exchange = item.wants
    ? item.type === "wanted"
      ? ` They can offer <strong>${escapeHtml(item.wants)}</strong>.`
      : ` They’d love help with <strong>${escapeHtml(item.wants)}</strong>.`
    : "";
  $("#swap-summary").innerHTML = (item.type === "wanted"
    ? `Teach <strong>${escapeHtml(item.skill)}</strong> to <strong>${escapeHtml(item.name)}</strong>.`
    : `Learn <strong>${escapeHtml(item.skill)}</strong> from <strong>${escapeHtml(item.name)}</strong>.`) + exchange;
  const form = $("#swap-form");
  form.elements.offer.value = state.profile?.teaches || "";
  form.elements.message.value = "";
  $("#swap-dialog").showModal();
}

function openChat(id) {
  const user = auth?.currentUser;
  const swap = [...state.incomingSwaps, ...state.outgoingSwaps].find(item => item.id === id);
  if (!user || !db || !swap || swap.status === "deleting" || (swap.senderId !== user.uid && swap.recipientId !== user.uid)) {
    showToast("Could not open this conversation. Please reload and try again.");
    return;
  }
  activeChat = swap;
  const otherId = swap.senderId === user.uid ? swap.recipientId : swap.senderId;
  const otherName = swap.status === "accepted" && acceptedNames.get(otherId) || (swap.senderId === user.uid ? swap.recipientName : swap.senderName);
  $("#chat-title").textContent = `Chat with ${otherName}`;
  $("#chat-messages").replaceChildren();
  $("#chat-status").textContent = "Loading messages...";
  $("#chat-message").value = "";
  $("#chat-form button").disabled = true;
  $("#chat-dialog").showModal();
  unsubscribeChat = db.collection("swaps").doc(id).collection("messages")
    .orderBy("createdAt", "desc").limit(100).onSnapshot(snapshot => {
      if (activeChat?.id !== id) return;
      const container = $("#chat-messages");
      container.replaceChildren();
      for (const doc of [...snapshot.docs].reverse()) {
        const message = doc.data();
        const own = message.senderId === user.uid;
        const bubble = document.createElement("div");
        bubble.className = own ? "chat-message own" : "chat-message";
        const sender = document.createElement("strong");
        sender.textContent = own ? "You" : otherName;
        bubble.append(sender, document.createTextNode(message.text));
        container.append(bubble);
      }
      container.scrollTop = container.scrollHeight;
      $("#chat-status").textContent = snapshot.empty ? "No messages yet. Say hello!" : "Showing the most recent 100 messages.";
      chatReady = true;
      $("#chat-form button").disabled = chatSending;
    }, error => {
      if (activeChat?.id !== id) return;
      console.error("Could not load messages:", error);
      $("#chat-status").textContent = "Could not load messages. Close the chat and try again.";
      chatReady = false;
      $("#chat-form button").disabled = true;
    });
}

function formatCalendarDate(date) {
  const pad = number => String(number).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

function formatCalendarTime(milliseconds) {
  const date = new Date(milliseconds);
  return `${formatCalendarDate(date)} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function calendarDayEnd(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
}

function overlaps(firstStart, firstEnd, secondStart, secondEnd) {
  return firstStart < secondEnd && secondStart < firstEnd;
}

const timezoneFormatters = new Map();

function timezoneParts(milliseconds, timezone) {
  if (!timezoneFormatters.has(timezone)) {
    timezoneFormatters.set(timezone, new Intl.DateTimeFormat("en-US-u-ca-gregory-nu-latn", {
      timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }));
  }
  const parts = {};
  for (const part of timezoneFormatters.get(timezone).formatToParts(new Date(milliseconds))) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return parts;
}

function wallTimeToMillis(day, minutes, timezone, endBoundary) {
  const target = day + minutes * 60000;
  const offsets = new Set([-172800000, 0, 172800000].map(delta => {
    const sample = target + delta;
    const parts = timezoneParts(sample, timezone);
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - sample;
  }));
  const candidates = [...offsets].map(offset => target - offset);
  const matches = candidates.filter(candidate => {
    const parts = timezoneParts(candidate, timezone);
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) === target;
  });
  // Cover both sides of repeated or skipped local times during clock changes.
  const possible = matches.length ? matches : candidates;
  return endBoundary ? Math.max(...possible) : Math.min(...possible);
}

function recurringIntervals(entries, start, end) {
  const results = [];
  for (const entry of entries) {
    const first = timezoneParts(start, entry.timezone);
    const last = timezoneParts(end - 1, entry.timezone);
    const firstDay = Date.UTC(first.year, first.month - 1, first.day) - 86400000;
    const lastDay = Date.UTC(last.year, last.month - 1, last.day);
    for (let day = firstDay; day <= lastDay; day += 86400000) {
      if (!entry.days.includes(new Date(day).getUTCDay())) continue;
      const startTime = wallTimeToMillis(day, entry.start, entry.timezone, false);
      const endMinutes = entry.end <= entry.start ? entry.end + 1440 : entry.end;
      const endTime = wallTimeToMillis(day, endMinutes, entry.timezone, true);
      if (overlaps(start, end, startTime, endTime)) results.push({ start: startTime, end: endTime });
    }
  }
  return results;
}

function recurringOverlaps(entries, start, end) {
  if (!entries.length) return false;
  if (end - start > 9 * 86400000) return true;
  return recurringIntervals(entries, start, end).length > 0;
}

function readRecurring(snapshot) {
  if (!snapshot.exists) return [];
  const entries = snapshot.data().entries;
  if (!Array.isArray(entries) || entries.length > 100 || entries.some(entry =>
    !entry || !Array.isArray(entry.days) || !entry.days.length || entry.days.length > 7
    || entry.days.some(day => !Number.isInteger(day) || day < 0 || day > 6)
    || !Number.isInteger(entry.start) || entry.start < 0 || entry.start > 1439
    || !Number.isInteger(entry.end) || entry.end < 0 || entry.end > 1440
    || entry.start === entry.end || typeof entry.timezone !== "string" || entry.timezone.length > 80)) {
    throw new Error("Invalid repeating calendar data.");
  }
  for (const entry of entries) timezoneParts(Date.now(), entry.timezone);
  return entries;
}

function recurringRef(userId) {
  return db.collection("users").doc(userId).collection("settings").doc("recurring");
}

function renderRecurringSettings() {
  const list = $("#recurring-list");
  list.replaceChildren();
  $("#recurring-form button").disabled = !recurringReady;
  if (!recurringEntries.length) {
    const empty = document.createElement("p");
    empty.className = "schedule-help";
    empty.textContent = recurringReady ? "No repeating unavailable times." : "Loading repeating times...";
    list.append(empty);
  }
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const time = minutes => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  for (const entry of recurringEntries) {
    const row = document.createElement("div");
    row.className = "availability-slot";
    const text = document.createElement("span");
    const dayText = entry.days.length === 7 ? "Every day" : entry.days.map(day => days[day]).join(", ");
    const timeText = entry.start === 0 && entry.end === 1440 ? "all day" : `${time(entry.start)}–${time(entry.end)}${entry.end < entry.start ? " (next day)" : ""}`;
    text.textContent = `${dayText}: ${timeText} (${entry.timezone})`;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "outline-button";
    button.textContent = "Remove";
    button.disabled = !recurringReady;
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await updateRecurring(entry, true);
        $("#recurring-status").textContent = "Repeating time removed.";
      } catch (error) {
        console.error("Could not remove repeating time:", error);
        $("#recurring-status").textContent = error.message || "Could not remove the repeating time. Please try again.";
        button.disabled = false;
      }
    });
    row.append(text, button);
    list.append(row);
  }
}

async function updateRecurring(entry, remove) {
  const user = auth?.currentUser;
  if (!user || !db || !recurringReady) throw new Error("Wait for your profile to load and try again.");
  const swaps = db.collection("swaps");
  const [incoming, outgoing] = await Promise.all([
    swaps.where("recipientId", "==", user.uid).get({ source: "server" }),
    swaps.where("senderId", "==", user.uid).get({ source: "server" })
  ]);
  const ids = [...new Set([...incoming.docs, ...outgoing.docs].map(doc => doc.id))];
  const settings = recurringRef(user.uid);
  await db.runTransaction(async transaction => {
    const snapshots = await Promise.all([
      transaction.get(settings),
      ...ids.map(id => transaction.get(swaps.doc(id)))
    ]);
    const previous = readRecurring(snapshots[0]);
    const entries = [...previous];
    const index = entries.findIndex(item => item.start === entry.start && item.end === entry.end
      && item.timezone === entry.timezone && item.days.length === entry.days.length
      && item.days.every((day, position) => day === entry.days[position]));
    if (remove) {
      if (index < 0) throw new Error("This repeating time was already removed.");
      entries.splice(index, 1);
    } else {
      if (index >= 0) throw new Error("This repeating time is already saved.");
      if (entries.length >= 100) throw new Error("Remove a repeating time before adding another.");
      entries.push(entry);
    }
    const conflicts = snapshots.slice(1).filter(snapshot => {
      if (!snapshot.exists) return false;
      const swap = snapshot.data();
      return swap.status === "accepted" && ["proposed", "confirmed"].includes(swap.lessonStatus)
        && swap.lessonEnd.toMillis() > Date.now()
        && recurringOverlaps([...previous, ...entries], swap.lessonStart.toMillis(), swap.lessonEnd.toMillis());
    });
    if (conflicts.length > 499) throw new Error("Too many lessons conflict to update at once. Please clear some lessons and try again.");
    transaction.set(settings, { entries });
    for (const conflict of conflicts) transaction.update(conflict.ref, { lessonStatus: null });
  });
}

$("#recurring-frequency").addEventListener("change", event => {
  $("#recurring-days").hidden = event.currentTarget.value !== "weekly";
});
$("#recurring-all-day").addEventListener("change", event => {
  $("#recurring-times").hidden = event.currentTarget.checked;
});
$("#recurring-form").addEventListener("submit", async event => {
  event.preventDefault();
  const button = $("#recurring-form button");
  button.disabled = true;
  try {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!timezone) throw new Error("Your time zone could not be detected.");
    const days = $("#recurring-frequency").value === "daily"
      ? [0, 1, 2, 3, 4, 5, 6]
      : $$("#recurring-days input:checked").map(input => Number(input.value));
    if (!days.length) throw new Error("Choose at least one day.");
    const allDay = $("#recurring-all-day").checked;
    const parseTime = value => {
      if (!/^\d{2}:\d{2}$/.test(value)) throw new Error("Choose a start and end time.");
      const [hours, minutes] = value.split(":").map(Number);
      if (hours > 23 || minutes > 59) throw new Error("Choose a valid time.");
      return hours * 60 + minutes;
    };
    const start = allDay ? 0 : parseTime($("#recurring-start").value);
    const end = allDay ? 1440 : parseTime($("#recurring-end").value);
    if (start === end) throw new Error("Choose different times, or select all day.");
    await updateRecurring({ days, start, end, timezone }, false);
    $("#recurring-status").textContent = "Repeating time saved. Overlapping lessons were cleared.";
  } catch (error) {
    console.error("Could not save repeating time:", error);
    $("#recurring-status").textContent = error.message || "Could not save the repeating time. Please try again.";
  } finally {
    button.disabled = !recurringReady;
  }
});

function readCalendarIntervals(snapshot) {
  if (!snapshot.exists) return [];
  const intervals = snapshot.data().intervals;
  if (!Array.isArray(intervals) || intervals.some(item =>
    !item || !Number.isSafeInteger(item.start) || !Number.isSafeInteger(item.end) || item.start >= item.end)) {
    throw new Error("Invalid calendar data. Please contact support.");
  }
  return intervals;
}

function timeOnCalendarDate(value, day = calendarDate) {
  if (!/^\d{2}:\d{2}$/.test(value)) throw new Error("Choose a valid time.");
  const [hours, minutes] = value.split(":").map(Number);
  const date = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes);
  if (date.getHours() !== hours || date.getMinutes() !== minutes) throw new Error("That time does not exist in your time zone.");
  return date.getTime();
}

async function updateUnavailable(entry, remove) {
  const user = auth?.currentUser;
  const swap = activeSchedule;
  if (!user || !swap || !scheduleReady) throw new Error("Reopen scheduling and try again.");
  const swapRef = db.collection("swaps").doc(swap.id);
  const calendarRef = swapRef.collection("calendar").doc(user.uid);
  await db.runTransaction(async transaction => {
    const [current, calendar] = await Promise.all([transaction.get(swapRef), transaction.get(calendarRef)]);
    if (!current.exists || current.data().status !== "accepted") throw new Error("This swap is no longer available.");
    const intervals = readCalendarIntervals(calendar).filter(item => item.end > Date.now());
    if (remove) {
      const index = intervals.findIndex(item => item.start === entry.start && item.end === entry.end);
      if (index < 0) throw new Error("That unavailable time has already been removed.");
      intervals.splice(index, 1);
    } else {
      if (intervals.length >= 200) throw new Error("Remove an unavailable time before adding another.");
      if (intervals.some(item => item.start === entry.start && item.end === entry.end)) throw new Error("That unavailable time is already on your calendar.");
      intervals.push(entry);
      const lesson = current.data();
      if (["proposed", "confirmed"].includes(lesson.lessonStatus)
        && overlaps(entry.start, entry.end, lesson.lessonStart.toMillis(), lesson.lessonEnd.toMillis())) {
        transaction.update(swapRef, { lessonStatus: null });
      }
    }
    transaction.set(calendarRef, { intervals });
  });
}

function entriesForCalendarDay(date) {
  const start = date.getTime();
  const end = calendarDayEnd(date);
  const oneTime = calendarEntries.filter(item => overlaps(start, end, item.start, item.end));
  const repeating = Object.entries(scheduleRecurring).flatMap(([ownerId, entries]) =>
    recurringIntervals(entries, start, end).map(item => ({ ...item, ownerId, repeating: true })));
  return [...oneTime, ...repeating];
}

function lessonHasRecurringConflict(swap) {
  return ["proposed", "confirmed"].includes(swap.lessonStatus)
    && Object.values(scheduleRecurring).some(entries =>
      recurringOverlaps(entries, swap.lessonStart.toMillis(), swap.lessonEnd.toMillis()));
}

function renderSchedule() {
  const user = auth?.currentUser;
  const swap = activeSchedule;
  if (!user || !swap || !calendarDate) return;
  const hasLesson = ["proposed", "confirmed"].includes(swap.lessonStatus);
  const conflict = hasLesson && lessonHasRecurringConflict(swap);
  const legacy = !("lessonStatus" in swap) && swap.scheduledAt;
  if (conflict) {
    $("#schedule-selected").textContent = "This lesson overlaps a repeating unavailable time and must be rescheduled.";
  } else if (hasLesson) {
    const label = swap.lessonStatus === "confirmed" ? "Confirmed" : swap.lessonProposer === user.uid ? "Waiting for their confirmation" : "Waiting for your confirmation";
    $("#schedule-selected").textContent = `${label}: ${formatCalendarTime(swap.lessonStart.toMillis())} – ${formatCalendarTime(swap.lessonEnd.toMillis())}`;
  } else if (legacy) {
    $("#schedule-selected").textContent = `Previous time: ${formatCalendarTime(swap.scheduledAt.toMillis())}. Propose it again so both people can confirm.`;
  } else {
    $("#schedule-selected").textContent = "No lesson time confirmed.";
  }
  $("#confirm-lesson").hidden = conflict || !(swap.lessonStatus === "proposed" && swap.lessonProposer !== user.uid);
  $("#confirm-lesson").disabled = !scheduleReady;
  $("#cancel-lesson").hidden = !hasLesson;
  $("#cancel-lesson").disabled = !scheduleReady;
  $("#calendar-actions").hidden = conflict || swap.lessonStatus !== "confirmed";
  $("#meeting-type").value = swap.meetingType || "";
  $("#meeting-type").disabled = !scheduleReady;
  $("#availability-form button").disabled = !scheduleReady;
  $("#proposal-form button").disabled = !scheduleReady;
  $("#calendar-date").textContent = `Selected date: ${formatCalendarDate(calendarDate)}`;
  $("#calendar-month").textContent = calendarDate.toLocaleDateString("en-GB", { month: "long", year: "numeric" });

  const grid = $("#calendar-grid");
  grid.replaceChildren();
  for (const day of ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]) {
    const label = document.createElement("span");
    label.textContent = day;
    grid.append(label);
  }
  const year = calendarDate.getFullYear();
  const month = calendarDate.getMonth();
  for (let i = 0; i < new Date(year, month, 1).getDay(); i++) grid.append(document.createElement("span"));
  const days = new Date(year, month + 1, 0).getDate();
  for (let day = 1; day <= days; day++) {
    const date = new Date(year, month, day);
    const entries = entriesForCalendarDay(date);
    const button = document.createElement("button");
    button.type = "button";
    button.className = `calendar-day${day === calendarDate.getDate() ? " selected" : ""}`;
    button.setAttribute("aria-pressed", String(day === calendarDate.getDate()));
    button.setAttribute("aria-label", `${formatCalendarDate(date)}${entries.some(item => item.ownerId === user.uid) ? ", you unavailable" : ""}${entries.some(item => item.ownerId !== user.uid) ? ", they are unavailable" : ""}`);
    button.textContent = day;
    const marks = document.createElement("span");
    marks.className = "calendar-marks";
    marks.setAttribute("aria-hidden", "true");
    marks.textContent = `${entries.some(item => item.ownerId === user.uid) ? "●" : ""}${entries.some(item => item.ownerId !== user.uid) ? "◆" : ""}`;
    button.append(marks);
    button.addEventListener("click", () => { calendarDate = date; renderSchedule(); });
    grid.append(button);
  }
  const list = $("#availability-list");
  list.replaceChildren();
  const selected = entriesForCalendarDay(calendarDate).sort((a, b) => a.start - b.start);
  if (!selected.length) {
    const empty = document.createElement("p");
    empty.className = "schedule-help";
    empty.textContent = "No unavailable times marked for this date.";
    list.append(empty);
  }
  for (const entry of selected) {
    const row = document.createElement("div");
    row.className = "availability-slot";
    const text = document.createElement("span");
    text.textContent = `${entry.ownerId === user.uid ? "You" : "Them"}: ${formatCalendarTime(entry.start)} – ${formatCalendarTime(entry.end)}${entry.repeating ? " (repeating)" : ""}`;
    row.append(text);
    if (entry.ownerId === user.uid && !entry.repeating) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "outline-button";
      button.textContent = "Remove";
      button.disabled = !scheduleReady;
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          await updateUnavailable(entry, true);
        } catch (error) {
          console.error("Could not remove unavailable time:", error);
          $("#availability-status").textContent = error.message || "Could not remove that time. Please try again.";
          button.disabled = false;
        }
      });
      row.append(button);
    }
    list.append(row);
  }
}

function updateScheduleReadiness() {
  const swap = activeSchedule;
  scheduleReady = Boolean(swap && scheduleCalendarReady
    && scheduleRecurringReady[swap.senderId] && scheduleRecurringReady[swap.recipientId]);
  if (scheduleReady) $("#availability-status").textContent = "";
  renderSchedule();
  if (scheduleReady && lessonHasRecurringConflict(swap) && !scheduleReconciling) {
    const generation = scheduleGeneration;
    scheduleReconciling = true;
    const swapRef = db.collection("swaps").doc(swap.id);
    db.runTransaction(async transaction => {
      const [current, sender, recipient] = await Promise.all([
        transaction.get(swapRef),
        transaction.get(recurringRef(swap.senderId)),
        transaction.get(recurringRef(swap.recipientId))
      ]);
      if (!current.exists) throw new Error("This swap is no longer available.");
      const lesson = current.data();
      if (["proposed", "confirmed"].includes(lesson.lessonStatus)
        && recurringOverlaps([...readRecurring(sender), ...readRecurring(recipient)], lesson.lessonStart.toMillis(), lesson.lessonEnd.toMillis())) {
        transaction.update(swapRef, { lessonStatus: null });
      }
    }).catch(error => {
      console.error("Could not clear the conflicting lesson:", error);
      if (generation === scheduleGeneration) $("#availability-status").textContent = "Could not clear the conflicting lesson. Please try again.";
    }).finally(() => {
      if (generation === scheduleGeneration) scheduleReconciling = false;
    });
  }
}

function watchScheduleRecurring(userId, swapId, generation) {
  const unsubscribe = recurringRef(userId).onSnapshot(snapshot => {
    if (generation !== scheduleGeneration || activeSchedule?.id !== swapId) return;
    try {
      scheduleRecurring[userId] = readRecurring(snapshot);
      scheduleRecurringReady[userId] = true;
      updateScheduleReadiness();
    } catch (error) {
      console.error("Could not read repeating times:", error);
      scheduleRecurringReady[userId] = false;
      updateScheduleReadiness();
      $("#availability-status").textContent = "Could not read repeating times. Close scheduling and try again.";
    }
  }, error => {
    if (generation !== scheduleGeneration || activeSchedule?.id !== swapId) return;
    console.error("Could not load repeating times:", error);
    scheduleRecurringReady[userId] = false;
    updateScheduleReadiness();
    $("#availability-status").textContent = "Could not load repeating times. Close scheduling and try again.";
  });
  unsubscribeScheduleRecurring.push(unsubscribe);
}

function openSchedule(id) {
  const user = auth?.currentUser;
  const swap = [...state.incomingSwaps, ...state.outgoingSwaps].find(item => item.id === id);
  if (!user || !db || !swap || swap.status !== "accepted" || (swap.senderId !== user.uid && swap.recipientId !== user.uid)) {
    showToast("Could not open scheduling. Please reload and try again.");
    return;
  }
  activeSchedule = swap;
  const generation = ++scheduleGeneration;
  scheduleReconciling = false;
  calendarEntries = [];
  scheduleRecurring = {};
  scheduleRecurringReady = {};
  scheduleCalendarReady = false;
  const initialDate = swap.lessonStart?.toDate() || swap.scheduledAt?.toDate() || new Date();
  calendarDate = new Date(initialDate.getFullYear(), initialDate.getMonth(), initialDate.getDate());
  scheduleReady = false;
  $("#availability-status").textContent = "Loading calendar...";
  $("#schedule-timezone").textContent = `Dates are DD/MM/YYYY. Times shown in your time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone || "local time"}.`;
  renderSchedule();
  $("#schedule-dialog").showModal();
  unsubscribeSchedule = db.collection("swaps").doc(id).collection("calendar").onSnapshot(snapshot => {
    if (generation !== scheduleGeneration || activeSchedule?.id !== id) return;
    try {
      calendarEntries = snapshot.docs.flatMap(doc => readCalendarIntervals(doc).map(item => ({ ...item, ownerId: doc.id })));
      scheduleCalendarReady = true;
      updateScheduleReadiness();
    } catch (error) {
      console.error("Could not read calendar:", error);
      scheduleCalendarReady = false;
      updateScheduleReadiness();
      $("#availability-status").textContent = "Could not read calendar data. Close scheduling and try again.";
    }
  }, error => {
    if (generation !== scheduleGeneration || activeSchedule?.id !== id) return;
    console.error("Could not load calendar:", error);
    scheduleCalendarReady = false;
    updateScheduleReadiness();
    $("#availability-status").textContent = "Could not load the calendar. Close scheduling and try again.";
  });
  watchScheduleRecurring(user.uid, id, generation);
  const otherId = swap.senderId === user.uid ? swap.recipientId : swap.senderId;
  db.collection("users").doc(otherId).collection("recurringAccess").doc(user.uid).set({ swapId: id })
    .then(() => {
      if (generation === scheduleGeneration && activeSchedule?.id === id && auth?.currentUser?.uid === user.uid) {
        watchScheduleRecurring(otherId, id, generation);
      }
    })
    .catch(error => {
      if (generation !== scheduleGeneration || activeSchedule?.id !== id) return;
      console.error("Could not access repeating times:", error);
      scheduleRecurringReady[otherId] = false;
      updateScheduleReadiness();
      $("#availability-status").textContent = "Could not access the other person's repeating times. Close scheduling and try again.";
    });
}

$("#schedule-dialog").addEventListener("close", () => {
  scheduleGeneration++;
  scheduleReconciling = false;
  if (unsubscribeSchedule) unsubscribeSchedule();
  unsubscribeSchedule = null;
  unsubscribeScheduleRecurring.forEach(unsubscribe => unsubscribe());
  unsubscribeScheduleRecurring = [];
  activeSchedule = null;
  calendarEntries = [];
  calendarDate = null;
  scheduleReady = false;
  scheduleCalendarReady = false;
  scheduleRecurring = {};
  scheduleRecurringReady = {};
});

$("#add-to-calendar").addEventListener("click", () => {
  const swap = activeSchedule;
  if (!scheduleReady || swap?.lessonStatus !== "confirmed" || lessonHasRecurringConflict(swap)) {
    showToast("Confirm a lesson time before adding it to your calendar.");
    return;
  }
  try {
    const formatDate = date => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    const start = swap.lessonStart.toMillis();
    const calendar = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Loop//Skill Swap//EN",
      "BEGIN:VEVENT",
      `UID:${Date.now()}-${Math.random().toString(36).slice(2)}@loop.local`,
      `DTSTAMP:${formatDate(new Date())}`,
      `DTSTART:${formatDate(new Date(start))}`,
      `DTEND:${formatDate(new Date(swap.lessonEnd.toMillis()))}`,
      "SUMMARY:Loop skill swap lesson",
      "END:VEVENT",
      "END:VCALENDAR",
      ""
    ].join("\r\n");
    const url = URL.createObjectURL(new Blob([calendar], { type: "text/calendar;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "loop-lesson.ics";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) {
    console.error("Could not create calendar file:", error);
    showToast("Could not create the calendar file. Please try again.");
  }
});

$("#cancel-lesson").addEventListener("click", async event => {
  const swap = activeSchedule;
  if (!swap || !db || !scheduleReady) return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await db.collection("swaps").doc(swap.id).update({ lessonStatus: null });
  } catch (error) {
    console.error("Could not clear lesson time:", error);
    $("#availability-status").textContent = "Could not clear the lesson. Please try again.";
  } finally {
    button.disabled = false;
  }
});

$("#availability-form").addEventListener("submit", async event => {
  event.preventDefault();
  const button = $("#availability-form button");
  button.disabled = true;
  try {
    const allDay = $("#unavailable-all-day").checked;
    const start = allDay ? calendarDate.getTime() : timeOnCalendarDate($("#unavailable-start").value);
    let end = allDay ? calendarDayEnd(calendarDate) : timeOnCalendarDate($("#unavailable-end").value);
    if (!allDay && end === start) throw new Error("Choose different start and end times, or select all day.");
    if (!allDay && end < start) {
      const nextDay = new Date(calendarDate.getFullYear(), calendarDate.getMonth(), calendarDate.getDate() + 1);
      end = timeOnCalendarDate($("#unavailable-end").value, nextDay);
    }
    if (end <= Date.now()) throw new Error("Choose a date and time that has not passed.");
    await updateUnavailable({ start, end }, false);
    $("#availability-status").textContent = "Unavailable time added. Any overlapping lesson was cleared.";
  } catch (error) {
    console.error("Could not add unavailable time:", error);
    $("#availability-status").textContent = error.message || "Could not add that time. Please try again.";
  } finally {
    button.disabled = !scheduleReady;
  }
});

$("#calendar-previous").addEventListener("click", () => {
  calendarDate = new Date(calendarDate.getFullYear(), calendarDate.getMonth() - 1, 1);
  renderSchedule();
});
$("#calendar-next").addEventListener("click", () => {
  calendarDate = new Date(calendarDate.getFullYear(), calendarDate.getMonth() + 1, 1);
  renderSchedule();
});
$("#unavailable-all-day").addEventListener("change", event => {
  $("#unavailable-times").hidden = event.currentTarget.checked;
});

async function saveLesson(start, end, confirm) {
  const user = auth?.currentUser;
  const swap = activeSchedule;
  if (!user || !swap || !db || !scheduleReady) throw new Error("Reopen scheduling and try again.");
  const swapRef = db.collection("swaps").doc(swap.id);
  await db.runTransaction(async transaction => {
    const [current, senderCalendar, recipientCalendar, senderRecurring, recipientRecurring] = await Promise.all([
      transaction.get(swapRef),
      transaction.get(swapRef.collection("calendar").doc(swap.senderId)),
      transaction.get(swapRef.collection("calendar").doc(swap.recipientId)),
      transaction.get(recurringRef(swap.senderId)),
      transaction.get(recurringRef(swap.recipientId))
    ]);
    if (!current.exists || current.data().status !== "accepted") throw new Error("This swap is no longer available.");
    const lesson = current.data();
    if (confirm) {
      if (lesson.lessonStatus !== "proposed" || lesson.lessonProposer === user.uid) throw new Error("This proposal has changed. Please review it again.");
      start = lesson.lessonStart.toMillis();
      end = lesson.lessonEnd.toMillis();
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start <= Date.now() || end <= start) {
      throw new Error("Choose a future time and a valid duration.");
    }
    const unavailable = [...readCalendarIntervals(senderCalendar), ...readCalendarIntervals(recipientCalendar)];
    if (unavailable.some(item => overlaps(start, end, item.start, item.end))
      || recurringOverlaps([...readRecurring(senderRecurring), ...readRecurring(recipientRecurring)], start, end)) {
      throw new Error("This lesson overlaps an unavailable time. Choose another time.");
    }
    if (confirm) {
      transaction.update(swapRef, {
        lessonStatus: "confirmed",
        lessonUpdatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    } else {
      transaction.update(swapRef, {
        lessonStart: firebase.firestore.Timestamp.fromMillis(start),
        lessonEnd: firebase.firestore.Timestamp.fromMillis(end),
        lessonProposer: user.uid,
        lessonStatus: "proposed",
        lessonUpdatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    }
  });
}

$("#proposal-form").addEventListener("submit", async event => {
  event.preventDefault();
  const button = $("#proposal-form button");
  button.disabled = true;
  try {
    const start = timeOnCalendarDate($("#proposal-time").value);
    const minutes = Number($("#proposal-duration").value);
    if (!Number.isSafeInteger(minutes) || minutes < 1) throw new Error("Enter a duration of at least one minute.");
    await saveLesson(start, start + minutes * 60000, false);
    $("#availability-status").textContent = "Proposed. The other person must confirm.";
  } catch (error) {
    console.error("Could not propose lesson:", error);
    $("#availability-status").textContent = error.message || "Could not propose the lesson. Please try again.";
  } finally {
    button.disabled = !scheduleReady;
  }
});

$("#confirm-lesson").addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await saveLesson(null, null, true);
    $("#availability-status").textContent = "Lesson confirmed.";
  } catch (error) {
    console.error("Could not confirm lesson:", error);
    $("#availability-status").textContent = error.message || "Could not confirm the lesson. Please try again.";
  } finally {
    button.disabled = !scheduleReady;
  }
});

$("#meeting-type").addEventListener("change", async event => {
  const swap = activeSchedule;
  const select = event.currentTarget;
  if (!swap || !db || !scheduleReady || !select.value) return;
  select.disabled = true;
  try {
    await db.collection("swaps").doc(swap.id).update({ meetingType: select.value });
  } catch (error) {
    console.error("Could not update meeting type:", error);
    $("#availability-status").textContent = "Could not save the meeting type. Please try again.";
    select.value = swap.meetingType || "";
  } finally {
    if (activeSchedule?.id === swap.id) select.disabled = !scheduleReady;
  }
});

$("#chat-dialog").addEventListener("close", () => {
  if (unsubscribeChat) unsubscribeChat();
  unsubscribeChat = null;
  activeChat = null;
  chatSending = false;
  chatReady = false;
});

$("#chat-form").addEventListener("submit", async event => {
  event.preventDefault();
  const user = auth?.currentUser;
  const chat = activeChat;
  const input = $("#chat-message");
  const text = input.value.trim();
  if (!user || !db || !chat || !chatReady || (chat.senderId !== user.uid && chat.recipientId !== user.uid)) {
    showToast("Could not send this message. Please sign in and reopen the chat.");
    return;
  }
  if (!text) {
    input.setCustomValidity("Please enter a message.");
    input.reportValidity();
    input.setCustomValidity("");
    return;
  }
  const button = $("#chat-form button");
  chatSending = true;
  button.disabled = true;
  try {
    await db.collection("swaps").doc(chat.id).collection("messages").add({
      senderId: user.uid,
      text,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    if (activeChat?.id === chat.id && auth?.currentUser?.uid === user.uid) input.value = "";
  } catch (error) {
    console.error("Could not send message:", error);
    if (activeChat?.id === chat.id) $("#chat-status").textContent = "Could not send your message. Please try again.";
  } finally {
    if (activeChat?.id === chat.id && auth?.currentUser?.uid === user.uid) {
      chatSending = false;
      button.disabled = !chatReady;
    }
  }
});

function authErrorMessage(error) {
  const messages = {
    "auth/email-already-in-use": "An account already exists for this email. Try signing in.",
    "auth/invalid-credential": "That email or password is not correct.",
    "auth/invalid-email": "Enter a valid email address.",
    "auth/network-request-failed": "Could not reach Firebase. Check your connection.",
    "auth/popup-closed-by-user": "Google sign-in was closed before it completed.",
    "auth/weak-password": "Use a password with at least 6 characters."
  };
  return messages[error?.code] || "Authentication could not be completed. Please try again.";
}

function showAuthError(message = "") {
  const element = $("#auth-error");
  element.textContent = message;
  element.hidden = !message;
}

function openAuth() {
  $("#firebase-setup-notice").hidden = firebaseReady;
  $("#google-signin").disabled = !firebaseReady;
  $("#email-submit").disabled = !firebaseReady;
  showAuthError();
  $("#auth-dialog").showModal();
}

function clearFilters() {
  state.category = "All";
  state.query = "";
  $("#search-input").value = "";
  render();
}

$$(".nav-link").forEach(button => button.addEventListener("click", () => setView(button.dataset.view)));
$$(".filter-chip").forEach(button => button.addEventListener("click", () => {
  state.category = button.dataset.category;
  render();
}));
$$("[data-search]").forEach(button => button.addEventListener("click", () => {
  state.query = button.dataset.search;
  state.category = "All";
  $("#search-input").value = state.query;
  render();
  $(".content-section").scrollIntoView({ behavior: "smooth" });
}));
$("#search-input").addEventListener("input", event => {
  state.query = event.target.value.trim();
  render();
});
$("#sort-select").addEventListener("change", event => {
  state.sort = event.target.value;
  render();
});
$("#clear-search").addEventListener("click", () => {
  if (listingsStatus === "signed-out") {
    openAuth();
  } else if (!state.query && state.category === "All" && state.view === "saved") {
    setView("offered");
  } else if (!state.query && state.category === "All" && filteredSkills().length === 0) {
    $("#offer-button").click();
  } else {
    clearFilters();
  }
});

$("#profile-button").addEventListener("click", () => {
  if (!auth?.currentUser) {
    openAuth();
    return;
  }
  $("#profile-dialog").showModal();
});

$("#offer-button").addEventListener("click", () => {
  if (!auth?.currentUser) {
    openAuth();
    return;
  }
  const type = state.view === "wanted" ? "wanted" : "offered";
  if (!privateName) {
    showToast("Add your first and last name in your profile before posting.");
    return;
  }
  editingLegacy = null;
  const form = type === "wanted" ? $("#wanted-form") : $("#offer-form");
  form.reset();
  form.elements.category.value = state.profile?.category || "Creative";
  updateLocationFields(form);
  form.closest("dialog").showModal();
});

function updateLocationFields(form) {
  const online = form.elements.locationType.value === "online";
  const fields = $(".location-fields", form);
  const country = form.elements.country;
  const city = form.elements.city;
  fields.hidden = online;
  country.required = !online;
  country.disabled = online;
  city.required = !online;
  city.disabled = online || !country.value;
}

for (const form of [$("#offer-form"), $("#wanted-form")]) {
  const country = form.elements.country;
  const city = form.elements.city;
  for (const [code, data] of Object.entries(window.LOOP_LOCATIONS).sort((a, b) => a[1].name.localeCompare(b[1].name))) {
    country.add(new Option(data.name, code));
  }
  country.addEventListener("change", () => {
    city.replaceChildren(new Option("Select a city / kibbutz", ""));
    const data = window.LOOP_LOCATIONS[country.value];
    if (data) {
      const options = document.createDocumentFragment();
      for (const name of data.cities) options.append(new Option(name, name));
      city.append(options);
    }
    updateLocationFields(form);
  });
  form.elements.locationType.addEventListener("change", () => updateLocationFields(form));
}

async function publishSkill(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const dialog = form.closest("dialog");
  const user = auth?.currentUser;
  if (!user) {
    dialog.close();
    openAuth();
    return;
  }
  if (!db) {
    showToast("Firestore could not load. Check your connection and try again.");
    return;
  }
  if (!privateName) {
    showToast("Add your first and last name in your profile before posting.");
    return;
  }
  const values = Object.fromEntries(new FormData(form));
  for (const name of ["skill", "description"]) {
    if (!values[name].trim()) {
      form.elements[name].setCustomValidity("Please enter a value.");
      form.elements[name].reportValidity();
      form.elements[name].setCustomValidity("");
      return;
    }
  }
  let location = "Online only";
  if (values.locationType !== "online") {
    const country = window.LOOP_LOCATIONS[values.country];
    if (!country || !country.cities.includes(values.city)) {
      showToast("Select a country and a city from the lists.");
      return;
    }
    location = `${values.city}, ${country.name}`;
    if (location.length > 200) {
      showToast("The selected location is too long. Please choose another.");
      return;
    }
  }
  const type = form.id === "wanted-form" ? "wanted" : "offered";
  const previous = editingLegacy;
  const displayName = privateName.firstName;
  const listingId = previous?.listingId || `listing-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const listing = {
    id: previous?.id || `${listingId}-${type}`,
    type,
    listingId,
    ownerId: user.uid,
    name: displayName,
    initials: Array.from(displayName)[0].toUpperCase(),
    avatar: "#537864",
    location,
    skill: values.skill.trim(),
    category: values.category,
    description: values.description.trim(),
    createdAt: previous?.createdAt || new Date().toISOString()
  };
  if (previous?.wants) listing.wants = previous.wants;
  const submitButton = form.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    if (previous) {
      const oldRef = db.collection("skills").doc(previous.id);
      const newRef = db.collection("publicSkills").doc(previous.id);
      const marker = db.collection("users").doc(user.uid).collection("migratedSkills").doc(previous.id);
      await db.runTransaction(async transaction => {
        const [oldListing, newListing, oldMarker] = await Promise.all([
          transaction.get(oldRef), transaction.get(newRef), transaction.get(marker)
        ]);
        if (previous.source === "local") {
          if (oldMarker.exists || oldListing.exists) throw new Error("This listing has changed; reload your profile.");
        } else if (!oldListing.exists || oldListing.data().ownerId !== user.uid) {
          throw new Error("The older listing is no longer available.");
        }
        if (newListing.exists) throw new Error("A listing with this ID already exists.");
        transaction.set(newRef, listing);
        if (oldListing.exists) transaction.delete(oldRef);
        if (!oldMarker.exists) transaction.set(marker, { migrated: true });
      });
      localLegacySkills = localLegacySkills.filter(item => item.id !== previous.id);
      renderLegacySkills();
    } else {
      await db.collection("publicSkills").doc(listing.id).set(listing);
    }
  } catch (error) {
    console.error("Could not publish listing:", error);
    showToast("Could not publish your skill. Check your connection and Firestore setup.");
    submitButton.disabled = false;
    return;
  }
  submitButton.disabled = false;
  state.profile = { ...state.profile, location: listing.location, category: listing.category };
  if (type === "offered") state.profile.teaches = listing.skill;
  let profileSaved = true;
  try {
    writeStorage("loop-profile", state.profile);
  } catch {
    profileSaved = false;
  }
  state.view = type;
  editingLegacy = null;
  state.category = "All";
  state.query = "";
  $("#search-input").value = "";
  updateProfileUI();
  dialog.close();
  render();
  showToast(profileSaved
    ? type === "wanted" ? "Your request is now listed" : "Your offer is now listed"
    : "Skill published, but profile preferences could not be saved.");
}

$("#offer-form").addEventListener("submit", publishSkill);
$("#wanted-form").addEventListener("submit", publishSkill);

$("#auth-switch").addEventListener("click", () => {
  authMode = authMode === "signin" ? "signup" : "signin";
  $("#email-submit").textContent = authMode === "signin" ? "Sign in" : "Create account";
  $("#auth-switch").textContent = authMode === "signin"
    ? "New here? Create an account"
    : "Already have an account? Sign in";
  $("#auth-form").elements.password.autocomplete = authMode === "signin" ? "current-password" : "new-password";
  showAuthError();
});

$("#auth-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!auth) return;
  showAuthError();
  const email = event.currentTarget.elements.email.value.trim();
  const password = event.currentTarget.elements.password.value;
  $("#email-submit").disabled = true;
  try {
    if (authMode === "signup") {
      await auth.createUserWithEmailAndPassword(email, password);
    } else {
      await auth.signInWithEmailAndPassword(email, password);
    }
    $("#auth-dialog").close();
    event.currentTarget.reset();
    showToast("Welcome to Loop");
  } catch (error) {
    showAuthError(authErrorMessage(error));
  } finally {
    $("#email-submit").disabled = false;
  }
});

$("#google-signin").addEventListener("click", async () => {
  if (!auth) return;
  showAuthError();
  try {
    await auth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
    $("#auth-dialog").close();
    showToast("Signed in with Google");
  } catch (error) {
    showAuthError(authErrorMessage(error));
  }
});

$("#signout-button").addEventListener("click", async () => {
  if (!auth) return;
  try {
    await auth.signOut();
    $("#profile-dialog").close();
    updateProfileUI();
    showToast("Signed out");
  } catch {
    showToast("Could not sign out. Please try again.");
  }
});

$("#swap-form").addEventListener("submit", async event => {
  event.preventDefault();
  const user = auth?.currentUser;
  const item = state.activeSkill;
  if (!user || !item || item.ownerId === user.uid || !db || !privateName) {
    showToast("Save your name in your profile and select another person's skill.");
    return;
  }
  const data = new FormData(event.currentTarget);
  const offer = data.get("offer").trim();
  if (!offer) {
    event.currentTarget.elements.offer.setCustomValidity("Please enter a skill to offer.");
    event.currentTarget.elements.offer.reportValidity();
    event.currentTarget.elements.offer.setCustomValidity("");
    return;
  }
  const request = {
    senderId: user.uid,
    senderName: privateName?.firstName,
    recipientId: item.ownerId,
    recipientName: item.name,
    skillId: item.id,
    skillName: item.skill,
    skillType: item.type,
    offer,
    message: data.get("message").trim(),
    status: "pending",
    createdAt: firebase.firestore.FieldValue.serverTimestamp()
  };
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await db.collection("swaps").add(request);
    $("#swap-dialog").close();
    showToast("Swap request sent");
  } catch (error) {
    console.error("Could not send swap request:", error);
    showToast("Could not send the request. Check your connection and try again.");
  } finally {
    button.disabled = false;
  }
});

$$("dialog:not(#tutorial-dialog) [data-close]").forEach(button => button.addEventListener("click", () => button.closest("dialog").close()));
$$("dialog:not(#tutorial-dialog)").forEach(dialog => dialog.addEventListener("click", event => {
  if (event.target === dialog) dialog.close();
}));

const savedTheme = readStorage("loop-theme", null);
if (savedTheme === "dark") document.body.classList.add("dark");
$("#theme-button").addEventListener("click", () => {
  document.body.classList.toggle("dark");
  writeStorage("loop-theme", document.body.classList.contains("dark") ? "dark" : "light");
});

if (auth) {
  auth.onAuthStateChanged(user => {
    const generation = ++authGeneration;
    if (unsubscribeName) unsubscribeName();
    unsubscribeName = null;
    if (unsubscribeLegacySkills) unsubscribeLegacySkills();
    unsubscribeLegacySkills = null;
    for (const record of nameListeners.values()) if (record.unsubscribe) record.unsubscribe();
    nameListeners = new Map();
    acceptedNames = new Map();
    privateName = null;
    nameReady = false;
    legacySkills = [];
    localLegacySkills = [];
    editingLegacy = null;
    $("#name-form").reset();
    $("#name-form button").disabled = true;
    $("#name-status").textContent = user ? "Loading your name..." : "Sign in to manage your name.";
    $("#legacy-status").textContent = user ? "Loading older listings..." : "";
    renderLegacySkills();
    if (unsubscribeRecurring) unsubscribeRecurring();
    unsubscribeRecurring = null;
    recurringEntries = [];
    recurringReady = false;
    $("#recurring-status").textContent = user ? "Loading repeating times..." : "Sign in to manage repeating times.";
    $("#recurring-timezone").textContent = `New times use your current time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone || "unavailable"}.`;
    renderRecurringSettings();
    if (unsubscribeSkills) unsubscribeSkills();
    unsubscribeSkills = null;
    unsubscribeSwaps.forEach(unsubscribe => unsubscribe());
    unsubscribeSwaps = [];
    if ($("#chat-dialog").open) $("#chat-dialog").close();
    if ($("#schedule-dialog").open) $("#schedule-dialog").close();
    if (unsubscribeChat) unsubscribeChat();
    unsubscribeChat = null;
    activeChat = null;
    chatSending = false;
    chatReady = false;
    if (unsubscribeSchedule) unsubscribeSchedule();
    unsubscribeSchedule = null;
    unsubscribeScheduleRecurring.forEach(unsubscribe => unsubscribe());
    unsubscribeScheduleRecurring = [];
    activeSchedule = null;
    calendarEntries = [];
    calendarDate = null;
    scheduleReady = false;
    scheduleCalendarReady = false;
    scheduleRecurring = {};
    scheduleRecurringReady = {};
    skills.length = 0;
    state.incomingSwaps = [];
    state.outgoingSwaps = [];
    listingsStatus = user ? (db ? "loading" : "error") : "signed-out";
    swapsStatus = user ? (db ? "loading" : "error") : "signed-out";
    updateProfileUI();
    render();
    if (!user || !db) return;
    loadLocalLegacySkills(user, generation);
    unsubscribeName = db.collection("users").doc(user.uid).collection("settings").doc("name").onSnapshot(snapshot => {
      if (generation !== authGeneration) return;
      privateName = snapshot.exists ? snapshot.data() : null;
      nameReady = true;
      $("#name-form button").disabled = false;
      $("#name-form").elements.firstName.value = privateName?.firstName || "";
      $("#name-form").elements.lastName.value = privateName?.lastName || "";
      $("#name-status").textContent = privateName ? "" : "Save your name to post or accept swaps.";
    }, error => {
      if (generation !== authGeneration) return;
      console.error("Could not load your name:", error);
      privateName = null;
      nameReady = false;
      $("#name-form button").disabled = true;
      $("#name-status").textContent = "Could not load your name. Please reload.";
    });
    unsubscribeLegacySkills = db.collection("skills").where("ownerId", "==", user.uid).onSnapshot(snapshot => {
      if (generation !== authGeneration) return;
      legacySkills = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
      $("#legacy-status").textContent = "";
      renderLegacySkills();
    }, error => {
      if (generation !== authGeneration) return;
      console.error("Could not load older listings:", error);
      $("#legacy-status").textContent = "Could not load older listings. Please reload.";
    });
    unsubscribeRecurring = recurringRef(user.uid).onSnapshot(snapshot => {
      if (generation !== authGeneration) return;
      try {
        recurringEntries = readRecurring(snapshot);
        recurringReady = true;
        if ($("#recurring-status").textContent === "Loading repeating times...") $("#recurring-status").textContent = "";
      } catch (error) {
        console.error("Could not read repeating times:", error);
        recurringReady = false;
        $("#recurring-status").textContent = "Could not read repeating times. Please reload.";
      }
      renderRecurringSettings();
    }, error => {
      if (generation !== authGeneration) return;
      console.error("Could not load repeating times:", error);
      recurringReady = false;
      $("#recurring-status").textContent = "Could not load repeating times. Please reload.";
      renderRecurringSettings();
    });
    unsubscribeSkills = db.collection("publicSkills").onSnapshot(snapshot => {
      if (generation !== authGeneration) return;
      skills.splice(0, skills.length, ...snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id })));
      listingsStatus = "ready";
      render();
    }, error => {
      if (generation !== authGeneration) return;
      console.error("Could not load listings:", error);
      skills.length = 0;
      listingsStatus = "error";
      render();
    });
    const loaded = { incomingSwaps: false, outgoingSwaps: false };
    let swapsFailed = false;
    for (const [field, key] of [["recipientId", "incomingSwaps"], ["senderId", "outgoingSwaps"]]) {
      const unsubscribe = db.collection("swaps").where(field, "==", user.uid).onSnapshot(snapshot => {
        if (generation !== authGeneration || swapsFailed) return;
        state[key] = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
        loaded[key] = true;
        if (loaded.incomingSwaps && loaded.outgoingSwaps) swapsStatus = "ready";
        watchAcceptedNames();
        render();
      }, error => {
        if (generation !== authGeneration) return;
        console.error("Could not load swaps:", error);
        swapsFailed = true;
        swapsStatus = "error";
        state.incomingSwaps = [];
        state.outgoingSwaps = [];
        render();
      });
      unsubscribeSwaps.push(unsubscribe);
    }
  });
}

document.addEventListener("keydown", event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    $("#search-input").focus();
  }
  if (event.key === "Escape") $("#search-input").blur();
});

updateProfileUI();
render();
