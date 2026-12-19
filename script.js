
// HOLA PEOPLE — Supabase Live Text Chat
const SUPABASE_URL = "https://odhlhkqgadcviyuyvgka.supabase.co";
const SUPABASE_KEY = "sb_publishable_93AsIiandIn4-LslqDIU9Q_VDeofqpO";

const $ = (id) => document.getElementById(id);

let db;
let currentUser = null;
let currentChat = null;
const ACTIVE_CHAT_STORAGE_KEY = "hola-people-active-chat";
let chatChannel = null;
let typingChannel = null;
let typingTimer = null;
let localTyping = false;
let waitingTimer = null;
let isWaiting = false;
let presenceChannel = null;
let friendRequestChannel = null;
let notificationAudioContext = null;
const seenFriendRequestIds = new Set();
let partnerUserId = null;
let friendsRefreshTimer = null;
let messagePollTimer = null;
let seenMessageIds = new Set();
let seenMessageSnapshots = new Map();

function displayMessageOnce(msg) {
  if (!msg || !msg.id) return;
  const snapshot = JSON.stringify(msg);
  if (seenMessageSnapshots.get(msg.id) === snapshot) return;
  const existing = document.querySelector('[data-msg-id="' + msg.id + '"]');
  if (existing) existing.remove();
  seenMessageIds.add(msg.id);
  seenMessageSnapshots.set(msg.id, snapshot);
  showMessage(msg);
}

async function pollChatMessages(chatId) {
  if (!currentUser || currentChat !== chatId) return;
  const { data, error } = await db.from("messages")
    .select("*")
    .eq("conversation_id", chatId)
    .order("created_at", { ascending: true });
  if (error) {
    console.error("Message sync failed:", error);
    return;
  }
  (data || []).forEach(displayMessageOnce);
}

let replyTargetId = null;
function showMessage(msg) {
  const text = msg && typeof msg === "object" ? msg.body : String(msg || "");
  const mine = msg && typeof msg === "object" ? msg.sender_id === currentUser.id : false;
  const box = $("messages");
  const empty = box.querySelector(".empty");
  if (empty) empty.remove();

  const node = document.createElement("div");
  node.className = mine ? "msg mine" : "msg";
  if (msg && msg.id) node.dataset.msgId = msg.id;

  if (msg && msg.reply_to) {
    const quote = document.createElement("div");
    quote.className = "msg-reply-quote";
    quote.textContent = "↪ Replying to a message…";
    node.appendChild(quote);
    db.from("messages").select("body,is_unsent").eq("id", msg.reply_to).maybeSingle().then(({data}) => {
      if (data) quote.textContent = "↪ " + (data.is_unsent ? "Message unsent" : String(data.body || "").slice(0,120));
    });
  }

  if (typeof text === "string" && text.startsWith("__HOLA_IMAGE__:")) {
    const imagePath = text.slice("__HOLA_IMAGE__:".length);
    const image = document.createElement("img");
    image.className = "chat-photo";
    image.alt = "Shared photo";
    image.loading = "lazy";
    db.storage.from("chat-images").createSignedUrl(imagePath, 3600).then(({data,error}) => {
      if (error) { image.alt = "Photo unavailable"; return; }
      image.src = data.signedUrl;
    });
    image.addEventListener("click", () => { if (image.src) window.open(image.src, "_blank", "noopener"); });
    node.appendChild(image);
  } else {
    const content = document.createElement("span");
    content.className = "msg-body";
    content.textContent = msg && msg.is_unsent ? "Message unsent" : text;
    node.appendChild(content);
    if (msg && msg.edited_at && !msg.is_unsent) {
      const edited = document.createElement("em");
      edited.className = "msg-edited";
      edited.textContent = " (edited)";
      node.appendChild(edited);
    }
  }

  if (msg && msg.reactions && typeof msg.reactions === "object") {
    const reactions = document.createElement("div");
    reactions.className = "msg-reactions";
    ["❤️","😂","😮","😢","😡","👍"].forEach(emoji => {
      const users = Array.isArray(msg.reactions[emoji]) ? msg.reactions[emoji] : [];
      if (!users.length) return;
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "reaction-chip" + (users.includes(currentUser.id) ? " selected" : "");
      chip.textContent = emoji + " " + users.length;
      chip.title = "React " + emoji;
      chip.addEventListener("click", () => toggleReaction(msg.id, emoji));
      reactions.appendChild(chip);
    });
    if (reactions.childElementCount) node.appendChild(reactions);
  }

  if (msg && msg.id && !msg.is_unsent) {
    // Quick reactions + reply arrow: hover on desktop, long-press on touch.
    const quickBar = document.createElement("div");
    quickBar.className = "msg-quickbar";
    ["😂","❤️","😮","😢","😡","👍"].forEach(emoji => {
      const reactionButton = document.createElement("button");
      reactionButton.type = "button";
      reactionButton.className = "msg-quick-reaction";
      reactionButton.textContent = emoji;
      reactionButton.title = emoji;
      reactionButton.addEventListener("click", event => {
        event.stopPropagation();
        quickBar.classList.remove("quickbar-open");
        toggleReaction(msg.id, emoji);
      });
      quickBar.appendChild(reactionButton);
    });
    const replyButton = document.createElement("button");
    replyButton.type = "button";
    replyButton.className = "msg-quick-reply";
    replyButton.textContent = "↩";
    replyButton.title = "Reply";
    replyButton.setAttribute("aria-label", "Reply to this message");
    replyButton.addEventListener("click", event => {
      event.stopPropagation();
      quickBar.classList.remove("quickbar-open");
      setReplyTarget(msg);
    });
    quickBar.appendChild(replyButton);
    node.appendChild(quickBar);

    let pressTimer = null;
    node.addEventListener("pointerdown", event => {
      if (event.pointerType === "touch" || event.pointerType === "pen") {
        pressTimer = setTimeout(() => {
          quickBar.classList.add("quickbar-open");
          pressTimer = null;
        }, 500);
      }
    });
    ["pointerup","pointerleave","pointercancel"].forEach(eventName => node.addEventListener(eventName, () => {
      if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
    }));

    const actionsWrap = document.createElement("div");
    actionsWrap.className = "msg-actions-wrap";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "msg-options-toggle";
    toggle.textContent = "⋯";
    toggle.setAttribute("aria-label","Message options");
    const menu = document.createElement("div");
    menu.className = "msg-options-menu";
    menu.hidden = true;
    toggle.addEventListener("click", event => {
      event.stopPropagation();
      document.querySelectorAll(".msg-options-menu").forEach(other => { if (other !== menu) other.hidden = true; });
      menu.hidden = !menu.hidden;
    });
    const addAction = (label, fn) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click", async event => { event.stopPropagation(); menu.hidden = true; await fn(); });
      menu.appendChild(button);
    };
    addAction("Reply", () => setReplyTarget(msg));
    addAction("Copy", async () => {
      try { await navigator.clipboard.writeText(text.startsWith("__HOLA_IMAGE__:") ? "[Photo]" : text); alert("Copied!"); }
      catch (_) { prompt("Copy this message:", text); }
    });
    addAction("React", () => {
      const choice = prompt("Choose reaction: ❤️ Love, 😂 Funny, 😮 Wow, 😢 Sad, 😡 Angry, 👍 Like", "❤️");
      if (["❤️","😂","😮","😢","😡","👍"].includes(choice)) return toggleReaction(msg.id, choice);
      alert("Please enter one of: ❤️ 😂 😮 😢 😡 👍");
    });
    if (mine && !msg.is_unsent && !text.startsWith("__HOLA_IMAGE__:")) {
      addAction("Edit", async () => {
        const updated = prompt("Edit your message:", text);
        if (updated === null || !updated.trim() || updated.trim() === text) return;
        if (updated.trim().length > 500) return alert("Maximum 500 characters.");
        const {error} = await db.rpc("edit_chat_message", {p_message_id:msg.id,p_body:updated.trim()});
        if (error) return alert("Edit failed: " + error.message);
        await pollChatMessages(currentChat);
      });
      addAction("Delete", async () => {
        if (!confirm("Delete this message for yourself and the other person?")) return;
        const {error} = await db.rpc("delete_chat_message", {p_message_id:msg.id});
        if (error) return alert("Delete failed: " + error.message);
        node.remove(); seenMessageIds.delete(msg.id);
      });
      addAction("Unsend", async () => {
        if (!confirm("Unsend this message for everyone?")) return;
        const {error} = await db.rpc("unsend_chat_message", {p_message_id:msg.id});
        if (error) return alert("Unsend failed: " + error.message);
        await pollChatMessages(currentChat);
      });
    }
    actionsWrap.append(toggle,menu);
    node.appendChild(actionsWrap);
  }

  const time = document.createElement("small");
  time.textContent = mine ? "You" : "Stranger";
  node.appendChild(time);
  box.appendChild(node);
  box.scrollTop = box.scrollHeight;
}
function setReplyTarget(msg) {
  replyTargetId = msg.id;
  const input = $("message");
  const body = msg.is_unsent ? "Message unsent" : String(msg.body || "");
  input.placeholder = "Replying: " + body.slice(0,55);
  input.focus();
}
async function toggleReaction(messageId, emoji) {
  const {error} = await db.rpc("react_chat_message", {p_message_id:messageId,p_emoji:emoji});
  if (error) { alert("Reaction failed: " + error.message); return; }
  await pollChatMessages(currentChat);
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
      const chatCounter = $("chatOnlineCount");
      if (counter) counter.textContent = String(count);
      if (chatCounter) chatCounter.textContent = String(count);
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
  try { localStorage.setItem(ACTIVE_CHAT_STORAGE_KEY, chatId); } catch (storageError) { console.warn("Could not persist active chat:", storageError); }
  clearTimeout(typingTimer);
  localTyping = false;
  $("typingIndicator").hidden = true;
  if (typingChannel) { await db.removeChannel(typingChannel); typingChannel = null; }
  clearInterval(messagePollTimer);
  messagePollTimer = null;
  seenMessageIds = new Set();
  seenMessageSnapshots = new Map();

  $("partner").textContent = "Stranger";
  clearMessages();

  const { data: conversation, error: conversationError } = await db
    .from("conversations")
    .select("user_a,user_b")
    .eq("id", chatId)
    .single();

  if (conversationError) {
    console.error("Could not load chat participants:", conversationError);
    partnerUserId = null;
  } else {
    partnerUserId = conversation.user_a === currentUser.id ? conversation.user_b : conversation.user_a;
  }
  const addFriendButton = $("addFriend");
  if (addFriendButton) addFriendButton.disabled = !partnerUserId;

  const { data, error } = await db
    .from("messages")
    .select("*")
    .eq("conversation_id", chatId)
    .order("created_at", { ascending: true });

  if (error) {
    alert("Could not load messages: " + error.message);
    return;
  }

  (data || []).forEach(displayMessageOnce);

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
        displayMessageOnce(payload.new);
      }
    )
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "messages",
        filter: "conversation_id=eq." + chatId
      },
      (payload) => {
        const existing = document.querySelector('[data-msg-id="' + payload.new.id + '"]');
        if (existing) existing.remove();
        seenMessageIds.delete(payload.new.id);
        seenMessageSnapshots.delete(payload.new.id);
        displayMessageOnce(payload.new);
      }
    )
    .on(
      "postgres_changes",
      {
        event: "DELETE",
        schema: "public",
        table: "messages",
        filter: "conversation_id=eq." + chatId
      },
      (payload) => {
        const id = payload.old && payload.old.id;
        if (id) { const existing = document.querySelector('[data-msg-id="' + id + '"]'); if (existing) existing.remove(); seenMessageIds.delete(id); seenMessageSnapshots.delete(id); }
      }
    )
    .subscribe();

  typingChannel = db.channel("chat-typing-" + chatId);
  typingChannel
    .on("broadcast", { event: "typing" }, ({ payload }) => {
      if (!payload || payload.user_id === currentUser.id || payload.user_id !== partnerUserId) return;
      $("typingIndicator").hidden = !payload.isTyping;
    })
    .subscribe();

  // Poll as a reliable fallback if Realtime delivery is unavailable.
  messagePollTimer = setInterval(() => pollChatMessages(chatId), 1500);
}

function sendTypingStatus(isTyping) {
  if (!typingChannel || !currentChat || !currentUser) return;
  if (localTyping === isTyping && isTyping) return;
  localTyping = isTyping;
  typingChannel.send({
    type: "broadcast",
    event: "typing",
    payload: { user_id: currentUser.id, isTyping }
  }).catch(error => console.error("Typing status failed:", error));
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
  sendTypingStatus(false);
}

async function sendPhoto(file) {
  if (!file || !currentChat || !currentUser) return;
  const allowed = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif"
  };
  const extension = allowed[file.type];
  if (!extension) {
    alert("Please choose a JPG, PNG, WEBP, or GIF image.");
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    alert("Image size must be 5 MB or less.");
    return;
  }

  const button = $("photoButton");
  button.disabled = true;
  const originalLabel = button.textContent;
  button.textContent = "Uploading…";
  const chatId = currentChat;
  const path = chatId + "/" + currentUser.id + "/" + crypto.randomUUID() + "." + extension;
  try {
    const { error: uploadError } = await db.storage.from("chat-images").upload(path, file, {
      contentType: file.type,
      cacheControl: "3600",
      upsert: false
    });
    if (uploadError) throw uploadError;

    const { error: messageError } = await db.from("messages").insert({
      conversation_id: chatId,
      sender_id: currentUser.id,
      body: "__HOLA_IMAGE__:" + path
    });
    if (messageError) {
      await db.storage.from("chat-images").remove([path]);
      throw messageError;
    }
  } catch (error) {
    console.error("Photo send failed:", error);
    alert("Could not send photo: " + error.message);
  } finally {
    button.disabled = false;
    button.textContent = originalLabel;
    $("photoInput").value = "";
  }
}

async function leaveChat() {
  clearInterval(messagePollTimer);
  messagePollTimer = null;
  seenMessageIds = new Set();
  seenMessageSnapshots = new Map();
  clearInterval(waitingTimer);
  waitingTimer = null;
  isWaiting = false;

  if (chatChannel) {
    await db.removeChannel(chatChannel);
    chatChannel = null;
  }
  clearTimeout(typingTimer);
  if (typingChannel) { await db.removeChannel(typingChannel); typingChannel = null; }
  $("typingIndicator").hidden = true;

  if (currentChat) {
    await db.rpc("end_chat", { p_chat_id: currentChat });
  } else if (currentUser) {
    await db.rpc("leave_waiting_queue");
  }

  currentChat = null;
  partnerUserId = null;
  try { localStorage.removeItem(ACTIVE_CHAT_STORAGE_KEY); } catch (storageError) { console.warn("Could not clear saved chat:", storageError); }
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
  partnerUserId = null;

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
    setupFriendRequestNotifications();

    $("start").disabled = false;
    $("partner").textContent = "Ready to chat";

    // Restore the exact active conversation saved in this browser first.
    // Fall back to finding the latest active conversation for this user.
    let restoreChatId = null;
    let savedChatId = null;
    try { savedChatId = localStorage.getItem(ACTIVE_CHAT_STORAGE_KEY); } catch (storageError) { console.warn("Could not read saved chat:", storageError); }

    if (savedChatId) {
      const { data: savedChat, error: savedChatError } = await db
        .from("conversations")
        .select("id")
        .eq("id", savedChatId)
        .eq("status", "active")
        .or(`user_a.eq.${currentUser.id},user_b.eq.${currentUser.id}`)
        .maybeSingle();
      if (savedChatError) console.error("Saved chat restore check failed:", savedChatError);
      if (savedChat && savedChat.id) restoreChatId = savedChat.id;
    }

    if (!restoreChatId) {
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
      if (activeChats && activeChats.length > 0) restoreChatId = activeChats[0].id;
    }

    if (restoreChatId) {
      document.body.classList.add("chat-active");
      $("setup").hidden = true;
      $("chat").hidden = false;
      await openChat(restoreChatId);
    } else {
      try { localStorage.removeItem(ACTIVE_CHAT_STORAGE_KEY); } catch (storageError) { console.warn("Could not clear stale chat:", storageError); }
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

  const profileName = $("nickname").value.trim();
  if (profileName) {
    const { error: profileError } = await db.from("profiles").upsert({
      user_id: currentUser.id,
      nickname: profileName,
      updated_at: new Date().toISOString()
    }, { onConflict: "user_id" });
    if (profileError) {
      console.error("Profile save failed:", profileError);
      alert("Could not save your nickname: " + profileError.message);
      return;
    }
  }
  await startMatching();
});

$("messageForm").addEventListener("submit", sendMessage);
$("message").addEventListener("input", () => {
  const hasText = Boolean($("message").value.trim());
  sendTypingStatus(hasText);
  clearTimeout(typingTimer);
  if (hasText) typingTimer = setTimeout(() => sendTypingStatus(false), 2200);
});
$("next").addEventListener("click", nextStranger);
$("photoButton").addEventListener("click", () => { if (currentChat) $("photoInput").click(); });
$("photoInput").addEventListener("change", event => { const file = event.target.files && event.target.files[0]; if (file) sendPhoto(file); });
$("end").addEventListener("click", () => { closeChatMenu(); endChat(); });

$("report").addEventListener("click", () => { closeChatMenu(); reportUser(); });
$("block").addEventListener("click", () => { closeChatMenu(); blockUser(); });

initialize();

// CHAT ACTIONS MENU
const chatMenu = $("chatMenu");
const chatMenuToggle = $("chatMenuToggle");
function closeChatMenu() {
  if (chatMenu) chatMenu.hidden = true;
  if (chatMenuToggle) chatMenuToggle.setAttribute("aria-expanded", "false");
}
if (chatMenuToggle) chatMenuToggle.addEventListener("click", (event) => {
  event.stopPropagation();
  const opening = chatMenu.hidden;
  chatMenu.hidden = !opening;
  chatMenuToggle.setAttribute("aria-expanded", String(opening));
});
document.addEventListener("click", (event) => {
  if (chatMenu && !chatMenu.contains(event.target) && !chatMenuToggle.contains(event.target)) closeChatMenu();
});
document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeChatMenu(); });

// FRIEND REQUEST LIVE NOTIFICATIONS
function unlockNotificationAudio() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!notificationAudioContext) notificationAudioContext = new AudioContextClass();
    if (notificationAudioContext.state === "suspended") notificationAudioContext.resume();
  } catch (error) {
    console.warn("Notification sound is unavailable:", error);
  }
}

function playFriendRequestSound() {
  try {
    unlockNotificationAudio();
    if (!notificationAudioContext || notificationAudioContext.state !== "running") return;
    const ctx = notificationAudioContext;
    [0, 0.16].forEach((delay, index) => {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = index === 0 ? 880 : 1175;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + delay);
      gain.gain.exponentialRampToValueAtTime(0.13, ctx.currentTime + delay + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + 0.2);
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start(ctx.currentTime + delay);
      oscillator.stop(ctx.currentTime + delay + 0.22);
    });
  } catch (error) {
    console.warn("Could not play friend request sound:", error);
  }
}

let friendToastTimer = null;
function showFriendRequestNotification(senderName, requestId) {
  const toast = $("friendRequestToast");
  const message = $("friendRequestToastText");
  if (!toast || !message) return;
  message.textContent = senderName + " sent you a friend request.";
  toast.hidden = false;
  toast.classList.remove("toast-visible");
  requestAnimationFrame(() => toast.classList.add("toast-visible"));
  clearTimeout(friendToastTimer);
  friendToastTimer = setTimeout(() => {
    toast.classList.remove("toast-visible");
    setTimeout(() => { toast.hidden = true; }, 250);
  }, 6500);
  playFriendRequestSound();

  if (document.hidden && "Notification" in window && Notification.permission === "granted") {
    const notice = new Notification("HOLA PEOPLE — New friend request", {
      body: senderName + " sent you a friend request.",
      tag: "friend-request-" + requestId
    });
    notice.onclick = () => {
      window.focus();
      $("friendsPanel") && showFriends();
      notice.close();
    };
  }
}

async function handleIncomingFriendRequest(request) {
  if (!request || !request.id || seenFriendRequestIds.has(request.id)) return;
  seenFriendRequestIds.add(request.id);
  const { data: profile } = await db.from("profiles")
    .select("nickname")
    .eq("user_id", request.sender_id)
    .maybeSingle();
  showFriendRequestNotification(profile && profile.nickname ? profile.nickname : "A HOLA member", request.id);
  if (friendsPanel && !friendsPanel.hidden) await loadFriends();
}

function setupFriendRequestNotifications() {
  if (!db || !currentUser || friendRequestChannel) return;
  friendRequestChannel = db.channel("friend-requests-" + currentUser.id)
    .on("postgres_changes", {
      event: "INSERT",
      schema: "public",
      table: "friend_requests",
      filter: "recipient_id=eq." + currentUser.id
    }, payload => handleIncomingFriendRequest(payload.new))
    .subscribe(status => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        console.error("Friend request notifications connection:", status);
      }
    });
}

// FRIEND REQUESTS AND FRIEND LIST
const friendsPanel = $("friendsPanel");
const friendsContent = $("friendsContent");

function closeFriendsPanel() {
  if (friendsPanel) friendsPanel.hidden = true;
}

async function loadFriends() {
  if (!currentUser || !friendsContent) return;
  friendsContent.innerHTML = '<p class="friends-loading">Loading friends...</p>';
  const { data: requests, error } = await db.from("friend_requests")
    .select("id,sender_id,recipient_id,status,created_at")
    .or(`sender_id.eq.${currentUser.id},recipient_id.eq.${currentUser.id}`)
    .order("created_at", { ascending: false });

  if (error) {
    friendsContent.innerHTML = '<p class="friends-empty">Friend feature setup is not complete yet. Please try again later.</p>';
    console.error("Friend list load failed:", error);
    return;
  }

  const rows = requests || [];
  const ids = [...new Set(rows.map(r => r.sender_id === currentUser.id ? r.recipient_id : r.sender_id))];
  let profiles = [];
  if (ids.length) {
    const result = await db.from("profiles").select("user_id,nickname").in("user_id", ids);
    if (!result.error) profiles = result.data || [];
  }
  const names = Object.fromEntries(profiles.map(p => [p.user_id, p.nickname]));
  const incoming = rows.filter(r => r.recipient_id === currentUser.id && r.status === "pending");
  const outgoing = rows.filter(r => r.sender_id === currentUser.id && r.status === "pending");
  const friends = rows.filter(r => r.status === "accepted");

  const section = (title, items, type) => {
    let out = '<div class="friends-section-title">' + title + '</div>';
    if (!items.length) return out + '<p class="friends-empty">Nothing here yet.</p>';
    items.forEach(r => {
      const other = r.sender_id === currentUser.id ? r.recipient_id : r.sender_id;
      const name = escapeFriendName(names[other] || "HOLA member");
      let actions = '';
      if (type === 'incoming') actions = '<div class="friend-actions"><button class="accept-friend" data-friend-action="accepted" data-id="' + r.id + '">Accept</button><button class="decline-friend" data-friend-action="declined" data-id="' + r.id + '">Decline</button></div>';
      if (type === 'outgoing') actions = '<span class="friend-status">Request sent</span>';
      out += '<div class="friend-row"><div><div class="friend-name">' + name + '</div><div class="friend-status">' + (type === 'friends' ? 'Friend' : type === 'incoming' ? 'Wants to be your friend' : 'Waiting for response') + '</div></div>' + actions + '</div>';
    });
    return out;
  };

  friendsContent.innerHTML =
    section("Friend Requests", incoming, "incoming") +
    section("Sent Requests", outgoing, "outgoing") +
    section("My Friends", friends, "friends");

  friendsContent.querySelectorAll("[data-friend-action]").forEach(button => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      const { error: updateError } = await db.from("friend_requests")
        .update({ status: button.dataset.friendAction, updated_at: new Date().toISOString() })
        .eq("id", button.dataset.id);
      if (updateError) {
        alert("Could not update request: " + updateError.message);
        button.disabled = false;
        return;
      }
      await loadFriends();
    });
  });
}

function escapeFriendName(value) {
  return String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}

async function showFriends() {
  if (!friendsPanel) return;
  friendsPanel.hidden = false;
  await loadFriends();
}

async function sendFriendRequest() {
  if (!partnerUserId || !currentUser || !currentChat) return;
  const button = $("addFriend");
  button.disabled = true;
  const { data: existing, error: lookupError } = await db.from("friend_requests")
    .select("id,status,sender_id,recipient_id")
    .or(`and(sender_id.eq.${currentUser.id},recipient_id.eq.${partnerUserId}),and(sender_id.eq.${partnerUserId},recipient_id.eq.${currentUser.id})`);
  if (lookupError) {
    alert("Friend request could not be checked: " + lookupError.message);
    button.disabled = false;
    return;
  }
  const prior = (existing || []).find(r => r.status === "accepted" || r.status === "pending");
  if (prior) {
    alert(prior.status === "accepted" ? "You are already friends." : "A friend request is already pending.");
    button.disabled = false;
    return;
  }
  const { error } = await db.from("friend_requests").insert({
    sender_id: currentUser.id,
    recipient_id: partnerUserId,
    status: "pending"
  });
  if (error) {
    alert("Friend request failed: " + error.message);
    button.disabled = false;
    return;
  }
  button.textContent = "✓ Request Sent";
  alert("Friend request sent!");
}

$("homeFriends")?.addEventListener("click", showFriends);
$("chatFriends")?.addEventListener("click", showFriends);
$("friendsClose")?.addEventListener("click", closeFriendsPanel);
$("addFriend")?.addEventListener("click", sendFriendRequest);
$("friendToastClose")?.addEventListener("click", () => { const toast = $("friendRequestToast"); toast.classList.remove("toast-visible"); setTimeout(() => { toast.hidden = true; }, 250); });
document.addEventListener("click", unlockNotificationAudio, { once: true });
document.addEventListener("keydown", event => { if (event.key === "Escape") closeFriendsPanel(); });

// LIGHT / DARK MODE SWITCH
const themeToggle = document.getElementById("themeToggle");
function setTheme(mode) {
  const dark = mode === "dark";
  document.body.classList.toggle("dark-mode", dark);
  localStorage.setItem("hola-people-theme", dark ? "dark" : "light");
  if (themeToggle) {
    themeToggle.textContent = dark ? "☀️ Light mode" : "🌙 Dark mode";
    themeToggle.setAttribute("aria-label", dark ? "Turn light mode on" : "Turn dark mode on");
  }
}
const savedTheme = localStorage.getItem("hola-people-theme");
if (savedTheme === "dark") document.body.classList.add("dark-mode");
if (themeToggle) {
  const dark = document.body.classList.contains("dark-mode");
  themeToggle.textContent = dark ? "☀️ Light mode" : "🌙 Dark mode";
  themeToggle.setAttribute("aria-label", dark ? "Turn light mode on" : "Turn dark mode on");
  themeToggle.addEventListener("click", () => {
    setTheme(document.body.classList.contains("dark-mode") ? "light" : "dark");
  });
}
$("menuDarkMode")?.addEventListener("click", () => { setTheme("dark"); closeChatMenu(); });
$("menuLightMode")?.addEventListener("click", () => { setTheme("light"); closeChatMenu(); });


