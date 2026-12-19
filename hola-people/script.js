// Frontend demo only. Real authentication, matchmaking and realtime messaging require a backend.
const $ = (id) => document.getElementById(id);
let nickname = "", warnings = 0;
$("start").addEventListener("click", () => {
  nickname = $("nickname").value.trim();
  const age = Number($("age").value);
  if (!nickname) return alert("Please enter a nickname.");
  if (!Number.isInteger(age) || age < 18 || age > 120 || !$("adult").checked) return alert("HOLA PEOPLE is for adults aged 18+ only. Please confirm your age.");
  if (!$("gender").value) return alert("Please choose a gender option.");
  $("setup").hidden = true; $("chat").hidden = false;
  $("partner").textContent = "Waiting for a stranger…";
  alert("This is a front-end preview. Real stranger matching will work after backend setup.");
});
$("messageForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("message").value.trim();
  if (!text) return;
  const node = document.createElement("div"); node.className = "msg mine";
  node.textContent = text;
  const time = document.createElement("small"); time.textContent = "You";
  node.appendChild(time); $("messages").appendChild(node); $("message").value = "";
  $("messages").scrollTop = $("messages").scrollHeight;
  // Do not treat this local preview as moderation or live chat.
});
$("next").addEventListener("click", () => alert("Matchmaking will be connected in the backend setup."));
$("end").addEventListener("click", () => { $("chat").hidden = true; $("setup").hidden = false; $("messages").innerHTML = '<div class="empty"><div class="bubble-icon">✦</div><h3>Say hello!</h3><p>Your conversation starts here.</p></div>'; });
$("report").addEventListener("click", () => { warnings++; alert("Report preview recorded locally. Real reports need backend moderation."); });
$("block").addEventListener("click", () => { alert("Block preview. Backend block list needs to be implemented."); $("chat").hidden = true; $("setup").hidden = false; });
