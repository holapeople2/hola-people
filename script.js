
// HOLA PEOPLE — Supabase Live Text Chat
const SUPABASE_URL = "https://odhlhkqgadcviyuyvgka.supabase.co";
const SUPABASE_KEY = "sb_publishable_93AsIiandIn4-LslqDIU9Q_VDeofqpO";

const $ = (id) => document.getElementById(id);

let db;
let currentUser = null;
let currentChat = null;
let chatChannel = null;
let waitingTimer = null;
let isWaiting = false;
let presenceChannel = null;

function showMessage(text, mine = false) {
  const box = $("messages");
  const empty = box.querySelector(".empty");
  if (empty) empty.remove();

  const node = document.createElement("div");
  node.className = mine ? "msg mine" : "msg";

  const content = document.createElement("span");
  content.textContent = text;

  const time = document.createElement("small");
  time.textContent = mine ? "You" : "Stranger";

  node.append(content, time);
  box.appendChild(node);
  box.scrollTop = box.scrollHeight;
}

function clearMessages() {
  $("messages").innerHTML =
    '<div class="empty"><div class="bubble-icon">✦</div><h3>Say hello!</h3><p>Your conversation starts here.</p></div>';
}

async function connect() {
  const { createClient } = await import(
    "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm"
  );

  db = createClient(SUPABASE_URL, SUPABASE_KEY);

  // Reuse the saved anonymous session when this visitor has already signed in.
  // Only create a new anonymous account when no valid session exists.
  const { data: sessionData, error: sessionError } = await db.auth.getSession();
  if (sessionError) throw sessionError;

  if (sessionData.session && sessionData.session.user) {
    currentUser = sessionData.session.user;
  } else {
    const { data, error } = await db.auth.signInAnonymously();
    if (error) throw error;
    currentUser = data.user;
  }

  // Track each active browser tab with Supabase Realtime Presence.
  presenceChannel = db.channel("hola-people-live-presence", {
    config: { presence: { key: currentUser.id + "-" + crypto.randomUUID() } }
  });
  presenceChannel
    .on("presence", { event: "sync" }, () => {
      const count = Object.keys(presenceChannel.presenceState()).length;
      const counter = $("onlineCount");
      if (counter) counter.textContent = String(count);
    })
    .subscribe(async (status) => {
      if (status === "SUBSCRIBED") {
        const { error: presenceError } = await presenceChannel.track({
          user_id: currentUser.id,
          online_at: new Date().toISOString()
        });
        if (presenceError) console.error("Presence tracking failed:", presenceError);
      }
    });
}

async function startMatching() {
  if (!currentUser) return;

  clearInterval(waitingTimer);
  isWaiting = true;
  currentChat = null;

  document.body.classList.add("chat-active");
  $("setup").hidden = true;
  $("chat").hidden = false;
  $("partner").textContent = "Finding a stranger...";
  clearMessages();

  const { data, error } = await db.rpc("find_stranger");

  if (error) {
    isWaiting = false;
    alert("Matching error: " + error.message);
    return;
  }

  const result = Array.isArray(data) ? data[0] : data;

  if (result && result.conversation_id) {
    await openChat(result.conversation_id);
    return;
  }

  $("partner").textContent = "Waiting for a stranger…";

  waitingTimer = setInterval(async () => {
    if (!isWaiting || currentChat) return;

    const { data: chats, error: findError } = await db
      .from("conversations")
      .select("id")
      .eq("status", "active")
      .or(`user_a.eq.${currentUser.id},user_b.eq.${currentUser.id}`)
      .order("created_at", { ascending: false })
      .limit(1);

    if (findError) {
      console.error(findError);
      return;
    }

    if (chats && chats.length > 0) {
      clearInterval(waitingTimer);
      waitingTimer = null;
      await openChat(chats[0].id);
    }
  }, 2000);
}

async function openChat(chatId) {
  clearInterval(waitingTimer);
  waitingTimer = null;
  isWaiting = false;
  currentChat = chatId;

  $("partner").textContent = "Stranger";
  clearMessages();

  const { data, error } = await db
    .from("messages")
    .select("*")
    .eq("conversation_id", chatId)
    .order("created_at", { ascending: true });

  if (error) {
    alert("Could not load messages: " + error.message);
    return;
  }

  (data || []).forEach((msg) => {
    showMessage(msg.body, msg.sender_id === currentUser.id);
  });

  if (chatChannel) {
    await db.removeChannel(chatChannel);
  }

  chatChannel = db
    .channel("chat-" + chatId)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "messages",
        filter: "conversation_id=eq." + chatId
      },
      (payload) => {
        const msg = payload.new;
        showMessage(msg.body, msg.sender_id === currentUser.id);
      }
    )
    .subscribe();
}

async function sendMessage(event) {
  event.preventDefault();

  const input = $("message");
  const body = input.value.trim();

  if (!body || !currentChat) return;

  if (body.length > 500) {
    alert("Maximum 500 characters.");
    return;
  }

  const { error } = await db.from("messages").insert({
    conversation_id: currentChat,
    sender_id: currentUser.id,
    body: body
  });

  if (error) {
    alert("Message failed: " + error.message);
    return;
  }

  input.value = "";
}

async function leaveChat() {
  clearInterval(waitingTimer);
  waitingTimer = null;
  isWaiting = false;

  if (chatChannel) {
    await db.removeChannel(chatChannel);
    chatChannel = null;
  }

  if (currentChat) {
    await db.rpc("end_chat", { p_chat_id: currentChat });
  } else if (currentUser) {
    await db.rpc("leave_waiting_queue");
  }

  currentChat = null;
}

async function endChat() {
  await leaveChat();

  document.body.classList.remove("chat-active");
  document.body.classList.remove("chat-active");
  $("chat").hidden = true;
  $("setup").hidden = false;
  clearMessages();
}

async function nextStranger() {
  await leaveChat();
  await startMatching();
}

// Clean up after successful report or block
async function finishModeration() {
  clearInterval(waitingTimer);
  waitingTimer = null;
  isWaiting = false;

  if (chatChannel) {
    await db.removeChannel(chatChannel);
    chatChannel = null;
  }

  currentChat = null;

  document.body.classList.remove("chat-active");
  $("chat").hidden = true;
  $("setup").hidden = false;
  clearMessages();
}

// REPORT USER
async function reportUser() {
  if (!currentChat) {
    return alert("There is no active chat to report.");
  }

  const reason = prompt(
    "Why are you reporting this user?",
    "Inappropriate behavior"
  );

  if (reason === null) return;

  const { error } = await db.rpc("report_user", {
    p_chat_id: currentChat,
    p_reason: reason.trim() || "Inappropriate behavior"
  });

  if (error) {
    alert("Report failed: " + error.message);
    return;
  }

  await finishModeration();
  alert("Report submitted successfully. Thank you.");
}

// BLOCK USER
async function blockUser() {
  if (!currentChat) {
    return alert("There is no active chat to block.");
  }

  if (!confirm("Are you sure you want to block this stranger?")) {
    return;
  }

  const { error } = await db.rpc("block_user", {
    p_chat_id: currentChat
  });

  if (error) {
    alert("Block failed: " + error.message);
    return;
  }

  await finishModeration();
  alert("User blocked successfully.");
}

async function initialize() {
  try {
    $("start").disabled = true;
    $("partner").textContent = "Connecting...";

    await connect();

    $("start").disabled = false;
    $("partner").textContent = "Ready to chat";

    // Restore an active conversation after a page refresh.
    const { data: activeChats, error: restoreError } = await db
      .from("conversations")
      .select("id")
      .eq("status", "active")
      .or(`user_a.eq.${currentUser.id},user_b.eq.${currentUser.id}`)
      .order("created_at", { ascending: false })
      .limit(1);

    if (restoreError) {
      console.error("Could not restore active chat:", restoreError);
      return;
    }

    if (activeChats && activeChats.length > 0) {
      document.body.classList.add("chat-active");
      $("setup").hidden = true;
      $("chat").hidden = false;
      await openChat(activeChats[0].id);
    }
  } catch (error) {
    console.error(error);
    alert("Connection failed: " + error.message);
    $("start").disabled = false;
  }
}

$("start").addEventListener("click", async () => {
  const nickname = $("nickname").value.trim();
  const age = Number($("age").value);

  if (!nickname) return alert("Please enter a nickname.");

  if (
    !Number.isInteger(age) ||
    age < 18 ||
    age > 120 ||
    !$("adult").checked
  ) {
    return alert("HOLA PEOPLE is for adults aged 18+ only.");
  }

  if (!$("gender").value) {
    return alert("Please choose a gender option.");
  }

  if (!currentUser) {
    return alert("Please wait for the connection to finish.");
  }

  await startMatching();
});

$("messageForm").addEventListener("submit", sendMessage);
$("next").addEventListener("click", nextStranger);
$("end").addEventListener("click", endChat);

$("report").addEventListener("click", reportUser);
$("block").addEventListener("click", blockUser);

initialize();


// LIGHT / DARK MODE SWITCH
const themeToggle = document.getElementById("themeToggle");
if (themeToggle) {
  const savedTheme = localStorage.getItem("hola-people-theme");
  if (savedTheme === "dark") document.body.classList.add("dark-mode");

  function updateThemeButton() {
    const dark = document.body.classList.contains("dark-mode");
    themeToggle.textContent = dark ? "☀️ Light mode" : "🌙 Dark mode";
    themeToggle.setAttribute("aria-label", dark ? "Turn light mode on" : "Turn dark mode on");
  }

  updateThemeButton();
  themeToggle.addEventListener("click", () => {
    document.body.classList.toggle("dark-mode");
    const dark = document.body.classList.contains("dark-mode");
    localStorage.setItem("hola-people-theme", dark ? "dark" : "light");
    updateThemeButton();
  });
}


// EMOJI PICKER
const emojiToggle = $("emojiToggle");
const emojiPicker = $("emojiPicker");
const messageInput = $("message");
const emojiList = ["😀","😃","😄","😁","😆","😅","😂","🤣","😊","😇","🙂","🙃","😉","😍","🥰","😘","😋","😎","🤩","🥳","🤗","🤔","🤭","😴","😭","😢","😡","🤬","👍","👎","👏","🙌","🙏","❤️","🧡","💛","💚","💙","💜","🖤","🤍","💔","💕","💞","💯","🔥","✨","🎉","🌹","🌸","🌍","☀️","🌙","⭐","🍀","☕","🍕","🎵","💃","🕺","🤝","👋","✌️","👌","💪","🫶","🥹","🤦","🤷","💐","🎂","🍫","🐱","🐶"];

if (emojiToggle && emojiPicker && messageInput) {
  emojiList.forEach((emoji) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = emoji;
    button.setAttribute("aria-label", emoji);
    button.addEventListener("click", () => {
      const start = messageInput.selectionStart ?? messageInput.value.length;
      const end = messageInput.selectionEnd ?? start;
      const value = messageInput.value;
      messageInput.value = value.slice(0, start) + emoji + value.slice(end);
      const cursor = start + emoji.length;
      messageInput.focus();
      messageInput.setSelectionRange(cursor, cursor);
      emojiPicker.hidden = true;
      emojiToggle.setAttribute("aria-expanded", "false");
    });
    emojiPicker.appendChild(button);
  });

  emojiToggle.addEventListener("click", () => {
    emojiPicker.hidden = !emojiPicker.hidden;
    emojiToggle.setAttribute("aria-expanded", String(!emojiPicker.hidden));
  });

  document.addEventListener("click", (event) => {
    if (!emojiPicker.contains(event.target) && !emojiToggle.contains(event.target)) {
      emojiPicker.hidden = true;
      emojiToggle.setAttribute("aria-expanded", "false");
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      emojiPicker.hidden = true;
      emojiToggle.setAttribute("aria-expanded", "false");
    }
  });
}
