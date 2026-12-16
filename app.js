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
let unsubscribeSwaps = [];
let unsubscribeChat = null;
let activeChat = null;
let chatSending = false;
let chatReady = false;
let unsubscribeSchedule = null;
let activeSchedule = null;
let calendarEntries = [];
let calendarDate = null;
let scheduleReady = false;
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

async function migrateLocalSkills(user, generation) {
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
    for (const item of localSkills.filter(skill => skill.ownerId === user.uid)) {
      if (generation !== authGeneration) return;
      const listing = {
        id: item.id,
        type: item.type || "offered",
        listingId: item.listingId || item.id,
        ownerId: user.uid,
        name: item.name,
        initials: item.initials,
        avatar: "#537864",
        location: item.location || item.neighborhood,
        skill: item.skill,
        category: item.category,
        description: item.description,
        createdAt: item.createdAt || new Date().toISOString()
      };
      if (item.wants) listing.wants = item.wants;
      const ref = db.collection("skills").doc(listing.id);
      const marker = db.collection("users").doc(user.uid).collection("migratedSkills").doc(listing.id);
      await db.runTransaction(async transaction => {
        const [previous, existing] = await Promise.all([transaction.get(marker), transaction.get(ref)]);
        if (previous.exists) return;
        if (existing.exists && existing.data().ownerId !== user.uid) {
          throw new Error("A listing with this ID belongs to another user.");
        }
        if (!existing.exists) transaction.set(ref, listing);
        transaction.set(marker, { migrated: true });
      });
    }
  } catch (error) {
    console.error("Could not migrate local listings:", error);
    if (generation === authGeneration) {
      showToast("Could not sync older listings. Check Firestore setup and reload; local data is safe.");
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
  return `
    <article class="skill-card">
      <div class="card-top">
        <div class="card-person">
          <span class="avatar card-avatar" style="background:#537864">${escapeHtml(item.initials)}</span>
          <div>
            <div class="person-name">${escapeHtml(item.name)}</div>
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
  const otherName = incoming ? swap.senderName : swap.recipientName;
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
      <button class="outline-button confirm-button swap-chat-button" data-open-chat="${escapeHtml(swap.id)}">Open chat</button>
      ${swap.status === "accepted" ? `<button class="outline-button confirm-button" data-open-schedule="${escapeHtml(swap.id)}">Schedule</button>` : ""}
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
  $("#swap-count").textContent = state.incomingSwaps.filter(swap => swap.status === "pending").length;
  $$(".nav-link").forEach(button => button.classList.toggle("active", button.dataset.view === state.view));
  $$(".filter-chip").forEach(button => button.classList.toggle("active", button.dataset.category === state.category));
  bindRenderedActions();
  if (activeSchedule) {
    const updated = [...state.incomingSwaps, ...state.outgoingSwaps].find(item => item.id === activeSchedule.id);
    if (updated) {
      activeSchedule = updated;
      renderSchedule();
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
      await db.collection("skills").doc(button.dataset.removeSkill).delete();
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
  $("#explore-again")?.addEventListener("click", () => setView("offered"));
  $("#sign-in-swaps")?.addEventListener("click", openAuth);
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
  if (!user || !db || !swap || (swap.senderId !== user.uid && swap.recipientId !== user.uid)) {
    showToast("Could not open this conversation. Please reload and try again.");
    return;
  }
  activeChat = swap;
  const otherName = swap.senderId === user.uid ? swap.recipientName : swap.senderName;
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

function renderSchedule() {
  const user = auth?.currentUser;
  const swap = activeSchedule;
  if (!user || !swap || !calendarDate) return;
  const hasLesson = ["proposed", "confirmed"].includes(swap.lessonStatus);
  const legacy = !("lessonStatus" in swap) && swap.scheduledAt;
  if (hasLesson) {
    const label = swap.lessonStatus === "confirmed" ? "Confirmed" : swap.lessonProposer === user.uid ? "Waiting for their confirmation" : "Waiting for your confirmation";
    $("#schedule-selected").textContent = `${label}: ${formatCalendarTime(swap.lessonStart.toMillis())} – ${formatCalendarTime(swap.lessonEnd.toMillis())}`;
  } else if (legacy) {
    $("#schedule-selected").textContent = `Previous time: ${formatCalendarTime(swap.scheduledAt.toMillis())}. Propose it again so both people can confirm.`;
  } else {
    $("#schedule-selected").textContent = "No lesson time confirmed.";
  }
  $("#confirm-lesson").hidden = !(swap.lessonStatus === "proposed" && swap.lessonProposer !== user.uid);
  $("#confirm-lesson").disabled = !scheduleReady;
  $("#cancel-lesson").hidden = !hasLesson;
  $("#cancel-lesson").disabled = !scheduleReady;
  $("#calendar-actions").hidden = swap.lessonStatus !== "confirmed";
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
    const end = calendarDayEnd(date);
    const entries = calendarEntries.filter(item => overlaps(date.getTime(), end, item.start, item.end));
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
  const selected = calendarEntries.filter(item => overlaps(calendarDate.getTime(), calendarDayEnd(calendarDate), item.start, item.end))
    .sort((a, b) => a.start - b.start);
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
    text.textContent = `${entry.ownerId === user.uid ? "You" : "Them"}: ${formatCalendarTime(entry.start)} – ${formatCalendarTime(entry.end)}`;
    row.append(text);
    if (entry.ownerId === user.uid) {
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

function openSchedule(id) {
  const user = auth?.currentUser;
  const swap = [...state.incomingSwaps, ...state.outgoingSwaps].find(item => item.id === id);
  if (!user || !db || !swap || swap.status !== "accepted" || (swap.senderId !== user.uid && swap.recipientId !== user.uid)) {
    showToast("Could not open scheduling. Please reload and try again.");
    return;
  }
  activeSchedule = swap;
  calendarEntries = [];
  const initialDate = swap.lessonStart?.toDate() || swap.scheduledAt?.toDate() || new Date();
  calendarDate = new Date(initialDate.getFullYear(), initialDate.getMonth(), initialDate.getDate());
  scheduleReady = false;
  $("#availability-status").textContent = "Loading calendar...";
  $("#schedule-timezone").textContent = `Dates are DD/MM/YYYY. Times shown in your time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone || "local time"}.`;
  renderSchedule();
  $("#schedule-dialog").showModal();
  unsubscribeSchedule = db.collection("swaps").doc(id).collection("calendar").onSnapshot(snapshot => {
    if (activeSchedule?.id !== id) return;
    try {
      calendarEntries = snapshot.docs.flatMap(doc => readCalendarIntervals(doc).map(item => ({ ...item, ownerId: doc.id })));
      scheduleReady = true;
      $("#availability-status").textContent = "";
    } catch (error) {
      console.error("Could not read calendar:", error);
      scheduleReady = false;
      $("#availability-status").textContent = "Could not read calendar data. Close scheduling and try again.";
    }
    renderSchedule();
  }, error => {
    if (activeSchedule?.id !== id) return;
    console.error("Could not load calendar:", error);
    scheduleReady = false;
    $("#availability-status").textContent = "Could not load the calendar. Close scheduling and try again.";
    renderSchedule();
  });
}

$("#schedule-dialog").addEventListener("close", () => {
  if (unsubscribeSchedule) unsubscribeSchedule();
  unsubscribeSchedule = null;
  activeSchedule = null;
  calendarEntries = [];
  calendarDate = null;
  scheduleReady = false;
});

$("#add-to-calendar").addEventListener("click", () => {
  const swap = activeSchedule;
  if (swap?.lessonStatus !== "confirmed") {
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
    const [current, senderCalendar, recipientCalendar] = await Promise.all([
      transaction.get(swapRef),
      transaction.get(swapRef.collection("calendar").doc(swap.senderId)),
      transaction.get(swapRef.collection("calendar").doc(swap.recipientId))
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
    if (unavailable.some(item => overlaps(start, end, item.start, item.end))) {
      throw new Error("This lesson overlaps an unavailable time. Choose another time.");
    }
    if (confirm) {
      transaction.update(swapRef, { lessonStatus: "confirmed" });
    } else {
      transaction.update(swapRef, {
        lessonStart: firebase.firestore.Timestamp.fromMillis(start),
        lessonEnd: firebase.firestore.Timestamp.fromMillis(end),
        lessonProposer: user.uid,
        lessonStatus: "proposed"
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
  const form = type === "wanted" ? $("#wanted-form") : $("#offer-form");
  form.reset();
  form.elements.location.value = state.profile?.location || "";
  form.elements.category.value = state.profile?.category || "Creative";
  form.closest("dialog").showModal();
});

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
  const values = Object.fromEntries(new FormData(form));
  for (const name of ["location", "skill", "description"]) {
    if (!values[name].trim()) {
      form.elements[name].setCustomValidity("Please enter a value.");
      form.elements[name].reportValidity();
      form.elements[name].setCustomValidity("");
      return;
    }
  }
  const type = form.id === "wanted-form" ? "wanted" : "offered";
  const displayName = user.displayName || user.email?.split("@")[0] || "Loop member";
  const listingId = `listing-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const listing = {
    id: `${listingId}-${type}`,
    type,
    listingId,
    ownerId: user.uid,
    name: displayName,
    initials: getInitials(displayName),
    avatar: "#537864",
    location: values.location.trim(),
    skill: values.skill.trim(),
    category: values.category,
    description: values.description.trim(),
    createdAt: new Date().toISOString()
  };
  const submitButton = form.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    await db.collection("skills").doc(listing.id).set(listing);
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
  if (!user || !item || item.ownerId === user.uid || !db) {
    showToast("Sign in and select another person's skill to send a request.");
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
    senderName: (user.displayName || user.email?.split("@")[0] || "Loop member").slice(0, 200),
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
    activeSchedule = null;
    calendarEntries = [];
    calendarDate = null;
    scheduleReady = false;
    skills.length = 0;
    state.incomingSwaps = [];
    state.outgoingSwaps = [];
    listingsStatus = user ? (db ? "loading" : "error") : "signed-out";
    swapsStatus = user ? (db ? "loading" : "error") : "signed-out";
    updateProfileUI();
    render();
    if (!user || !db) return;
    unsubscribeSkills = db.collection("skills").onSnapshot(snapshot => {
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
    migrateLocalSkills(user, generation);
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
