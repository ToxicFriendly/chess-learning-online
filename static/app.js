const socket = io();
const pieces = {
  K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙",
  k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟",
};
const lessons = [
  {
    title: "How the pieces move",
    body: "Pawns move forward one square (or two on their first move) and capture diagonally. Knights hop in an L-shape. Bishops move diagonally; rooks move in straight lines. Queens combine both, and kings move one square in any direction.",
  },
  {
    title: "Keep your king safe",
    body: "Your king is in check when an opponent's piece can capture it. You must get out of check immediately. Castling is a special king-and-rook move that can tuck your king away when the squares between them are clear.",
  },
  {
    title: "Spot a winning tactic",
    body: "Look for pieces your opponent left undefended, and notice when one move attacks two things at once (a fork). Before moving, ask: what can my opponent capture next? A safe, thoughtful move is often stronger than a flashy one.",
  },
];
const lobby = document.querySelector("#lobby");
const game = document.querySelector("#game");
const boardElement = document.querySelector("#chessboard");
const coachTip = document.querySelector("#coach-tip");
const appearanceToggle = document.querySelector("#appearance-toggle");
const appearancePanel = document.querySelector("#appearance-panel");
const themeChoice = document.querySelector("#theme-choice");
const pieceColorChoice = document.querySelector("#piece-color-choice");
let roomCode = "";
let myColor = "spectator";
let gameState = null;
let selectedSquare = null;
let lastMove = null;
let pendingAnimation = null;
let roomName = "";
const pieceColorSchemes = {
  classic: {
    light: ["#fff", "-1px -1px 1px #303a33, 1px -1px 1px #303a33, -1px 1px 1px #303a33, 1px 1px 1px #303a33, 0 2px 3px #15251c88"],
    dark: ["#27332d", "0 1px 1px #fff8"],
  },
  blue: {
    light: ["#d9f3ff", "-1px -1px 1px #16445b, 1px -1px 1px #16445b, -1px 1px 1px #16445b, 1px 1px 1px #16445b"],
    dark: ["#17617e", "0 1px 2px #effaff"],
  },
  red: {
    light: ["#ffe0dc", "-1px -1px 1px #71342f, 1px -1px 1px #71342f, -1px 1px 1px #71342f, 1px 1px 1px #71342f"],
    dark: ["#9a2434", "0 1px 2px #fff0f0"],
  },
  green: {
    light: ["#ddf7e3", "-1px -1px 1px #28553b, 1px -1px 1px #28553b, -1px 1px 1px #28553b, 1px 1px 1px #28553b"],
    dark: ["#247246", "0 1px 2px #f1fff3"],
  },
  purple: {
    light: ["#f0e2ff", "-1px -1px 1px #49345d, 1px -1px 1px #49345d, -1px 1px 1px #49345d, 1px 1px 1px #49345d"],
    dark: ["#65428a", "0 1px 2px #fff7ff"],
  },
};

function applyTheme(theme) {
  const selected = theme === "dark" ? "dark" : "light";
  document.body.dataset.theme = selected;
  themeChoice.value = selected;
  localStorage.setItem("chessly-theme", selected);
}

function applyPieceColors(scheme) {
  const selected = pieceColorSchemes[scheme] ? scheme : "classic";
  const colors = pieceColorSchemes[selected];
  document.documentElement.style.setProperty("--piece-light-color", colors.light[0]);
  document.documentElement.style.setProperty("--piece-light-shadow", colors.light[1]);
  document.documentElement.style.setProperty("--piece-dark-color", colors.dark[0]);
  document.documentElement.style.setProperty("--piece-dark-shadow", colors.dark[1]);
  pieceColorChoice.value = selected;
  localStorage.setItem("chessly-piece-colors", selected);
}

applyTheme(localStorage.getItem("chessly-theme") || "light");
applyPieceColors(localStorage.getItem("chessly-piece-colors") || "classic");
appearanceToggle.addEventListener("click", () => {
  const isOpening = appearancePanel.classList.contains("hidden");
  appearancePanel.classList.toggle("hidden", !isOpening);
  appearanceToggle.setAttribute("aria-expanded", String(isOpening));
});
themeChoice.addEventListener("change", () => applyTheme(themeChoice.value));
pieceColorChoice.addEventListener("change", () => applyPieceColors(pieceColorChoice.value));
document.addEventListener("click", (event) => {
  if (!event.target.closest(".appearance-menu")) {
    appearancePanel.classList.add("hidden");
    appearanceToggle.setAttribute("aria-expanded", "false");
  }
});

function showLobbyMessage(message) {
  document.querySelector("#lobby-message").textContent = message;
}

function createRoomCode() {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

function joinGame(code, options = {}) {
  roomCode = code.trim().toUpperCase();
  if (!roomCode) {
    showLobbyMessage("Enter a room code or create a new room.");
    return;
  }
  roomName = document.querySelector("#player-name").value.trim() || "Guest";
  socket.emit("join_game", { room: roomCode, name: roomName, ...options });
  showLobbyMessage("");
}

document.querySelector("#join-form").addEventListener("submit", (event) => {
  event.preventDefault();
  joinGame(document.querySelector("#room-code").value);
});
document.querySelector("#create-room").addEventListener("click", () => {
  const code = createRoomCode();
  document.querySelector("#room-code").value = code;
  joinGame(code);
});
document.querySelector("#play-bot").addEventListener("click", () => {
  const code = createRoomCode();
  document.querySelector("#room-code").value = code;
  joinGame(code, {
    bot: true,
    bot_level: document.querySelector("#bot-level").value,
  });
});
document.querySelector("#copy-room").addEventListener("click", async () => {
  const invite = new URL(window.location.href);
  invite.searchParams.set("room", roomCode);
  try {
    await navigator.clipboard.writeText(invite.toString());
    document.querySelector("#copy-room").textContent = "Link copied!";
  } catch {
    window.prompt("Copy this invite link:", invite.toString());
  }
});
document.querySelector("#new-game").addEventListener("click", () => {
  if (roomCode) socket.emit("new_game", { room: roomCode });
});

socket.on("connect", () => {
  const inviteCode = new URLSearchParams(window.location.search).get("room");
  if (inviteCode && !roomCode) {
    document.querySelector("#room-code").value = inviteCode;
    joinGame(inviteCode);
  }
});
socket.on("joined_game", (data) => {
  roomCode = data.room;
  myColor = data.color;
  lobby.classList.add("hidden");
  game.classList.remove("hidden");
  document.querySelector("#room-label").textContent = roomCode;
  const invite = new URL(window.location.href);
  invite.searchParams.set("room", roomCode);
  window.history.replaceState({}, "", invite);
  updateStatus();
});
socket.on("join_error", (data) => showLobbyMessage(data.message));
socket.on("game_state", (state) => {
  gameState = state;
  selectedSquare = null;
  renderBoard();
  renderPlayers();
  updateStatus();
});
socket.on("move_error", (data) => {
  coachTip.innerHTML = `<strong>Not quite.</strong><p>${escapeHtml(data.message)}</p>`;
});
socket.on("room_notice", (data) => {
  if (data.message === "A new game has started.") {
    lastMove = null;
    pendingAnimation = null;
    document.querySelector("#last-move").textContent = "Moves will appear here.";
  }
  coachTip.innerHTML = `<strong>Room update</strong><p>${escapeHtml(data.message)}</p>`;
});
socket.on("move_played", (move) => {
  lastMove = move;
  pendingAnimation = move;
  document.querySelector("#last-move").textContent = `Last move: ${move.san}`;
  if (move.checkmate) {
    setCoachTip("Checkmate!", "The king is in check with no legal escape. That's game over—well played!");
  } else if (move.check) {
    setCoachTip("Check!", "The king is under attack. The player to move must get their king out of check.");
  } else if (move.castling) {
    setCoachTip("Castling!", "The king moved two squares and the rook moved beside it. Castling helps protect your king.");
  } else if (move.promotion) {
    setCoachTip("Pawn promotion", "A pawn reached the far side of the board and became a queen. What a journey!");
  } else if (move.capture) {
    setCoachTip(move.mover === myColor ? "A capture!" : "A piece was captured", move.mover === myColor
      ? "You took an opponent's piece. Before your next move, check whether any of your own pieces are hanging."
      : "Your opponent took one of your pieces. Check whether you can recapture or create a stronger threat.");
  } else if (move.mover !== myColor) {
    setCoachTip("Opponent's move", `${move.san} — what is this move attacking?`);
  } else {
    setCoachTip("Nice move", "Look at the new position: what is your opponent threatening, and which of your pieces could use support?");
  }
});
socket.on("disconnect", () => {
  if (!game.classList.contains("hidden")) {
    document.querySelector("#status-text").textContent = "Connection lost. Reconnect to keep playing.";
    document.querySelector("#game-status").classList.add("alert");
  }
});

function setCoachTip(title, text) {
  coachTip.innerHTML = `<strong>${escapeHtml(title)}</strong><p>${escapeHtml(text)}</p>`;
}

function escapeHtml(text) {
  const element = document.createElement("span");
  element.textContent = text;
  return element.innerHTML;
}

function parseFen(fen) {
  return fen.split(" ")[0].split("/").flatMap((rank) => {
    const squares = [];
    for (const char of rank) {
      if (/\d/.test(char)) squares.push(...Array(Number(char)).fill(""));
      else squares.push(char);
    }
    return squares;
  });
}

function renderBoard() {
  if (!gameState) return;
  const position = parseFen(gameState.fen);
  const moves = gameState.legal_moves || [];
  const previousSquares = new Map(
    [...boardElement.children].map((square) => {
      const piece = square.querySelector(".piece");
      return [square.dataset.square, piece ? {
        piece: piece.cloneNode(true),
        rect: piece.getBoundingClientRect(),
      } : null];
    }),
  );
  boardElement.replaceChildren();
  for (let index = 0; index < 64; index += 1) {
    const row = Math.floor(index / 8);
    const column = index % 8;
    const squareName = `${"abcdefgh"[column]}${8 - row}`;
    const piece = position[index];
    const button = document.createElement("button");
    button.className = `square ${(row + column) % 2 ? "dark" : "light"}`;
    button.type = "button";
    button.dataset.square = squareName;
    button.setAttribute("role", "gridcell");
    button.setAttribute("aria-label", `${squareName}${piece ? ` ${pieceName(piece)}` : ""}`);
    if (selectedSquare === squareName) button.classList.add("selected");
    if (lastMove && [lastMove.from, lastMove.to].includes(squareName)) button.classList.add("last-move");
    if (selectedSquare && moves.some((move) => move.slice(0, 2) === selectedSquare && move.slice(2, 4) === squareName)) {
      button.classList.add("legal");
      if (piece) button.classList.add("has-piece");
    }
    if (piece) {
      const pieceElement = document.createElement("span");
      pieceElement.className = `piece ${piece === piece.toUpperCase() ? "white" : "black"}`;
      pieceElement.textContent = pieces[piece];
      button.append(pieceElement);
    }
    button.addEventListener("click", () => handleSquareClick(squareName, piece, moves));
    boardElement.append(button);
  }

  if (pendingAnimation) {
    const origin = previousSquares.get(pendingAnimation.from);
    const destination = boardElement.querySelector(`[data-square="${pendingAnimation.to}"]`);
    const landedPiece = destination && destination.querySelector(".piece");
    if (origin && landedPiece) {
      animateFloatingPiece(origin, landedPiece);
    }
    pendingAnimation = null;
  }
}

function animateFloatingPiece(origin, landedPiece) {
  const boardRect = boardElement.getBoundingClientRect();
  const targetRect = landedPiece.getBoundingClientRect();
  const startLeft = origin.rect.left - boardRect.left - boardElement.clientLeft;
  const startTop = origin.rect.top - boardRect.top - boardElement.clientTop;
  const endLeft = targetRect.left - boardRect.left - boardElement.clientLeft;
  const endTop = targetRect.top - boardRect.top - boardElement.clientTop;
  const floatingPiece = origin.piece;
  floatingPiece.classList.add("piece-floating");
  floatingPiece.setAttribute("aria-hidden", "true");
  floatingPiece.style.width = `${origin.rect.width}px`;
  floatingPiece.style.height = `${origin.rect.height}px`;
  floatingPiece.style.left = `${startLeft}px`;
  floatingPiece.style.top = `${startTop}px`;
  landedPiece.style.visibility = "hidden";
  boardElement.append(floatingPiece);

  const animation = floatingPiece.animate(
    [
      { left: `${startLeft}px`, top: `${startTop}px` },
      { left: `${endLeft}px`, top: `${endTop}px` },
    ],
    {
      duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 450,
      easing: "cubic-bezier(.2, .75, .25, 1)",
    },
  );
  animation.onfinish = () => {
    landedPiece.style.visibility = "";
    floatingPiece.remove();
  };
}

function pieceName(piece) {
  const names = { K: "white king", Q: "white queen", R: "white rook", B: "white bishop", N: "white knight", P: "white pawn",
    k: "black king", q: "black queen", r: "black rook", b: "black bishop", n: "black knight", p: "black pawn" };
  return names[piece];
}

function handleSquareClick(square, piece, moves) {
  if (!gameState || gameState.status !== "playing" || myColor === "spectator") return;
  if (gameState.turn !== myColor) {
    setCoachTip("Wait for your turn", "Take a moment to study the board while your opponent thinks.");
    return;
  }
  if (selectedSquare) {
    const candidates = moves.filter((move) => move.slice(0, 2) === selectedSquare && move.slice(2, 4) === square);
    if (candidates.length) {
      const move = candidates.find((candidate) => candidate.endsWith("q")) || candidates[0];
      socket.emit("make_move", { room: roomCode, move });
      selectedSquare = null;
      return;
    }
  }
  const isMine = piece && (myColor === "white" ? piece === piece.toUpperCase() : piece === piece.toLowerCase());
  if (isMine) {
    selectedSquare = square;
    const destinations = moves.filter((move) => move.slice(0, 2) === square).length;
    setCoachTip("Choose a destination", destinations ? "Highlighted squares are legal moves. Think about what each move protects or attacks." : "This piece has no legal moves right now.");
  } else {
    selectedSquare = null;
  }
  renderBoard();
}

function renderPlayers() {
  if (!gameState) return;
  const players = gameState.players || {};
  const you = roomName ? ` (you: ${roomName})` : "";
  document.querySelector("#white-player").textContent = (players.white || "Waiting for White") + (myColor === "white" ? you : "");
  document.querySelector("#black-player").textContent = (players.black || "Waiting for Black") + (myColor === "black" ? you : "");
}

function updateStatus() {
  if (!gameState) return;
  const statusElement = document.querySelector("#game-status");
  const text = document.querySelector("#status-text");
  statusElement.classList.remove("alert");
  if (gameState.status === "checkmate") {
    const winner = gameState.turn === "white" ? "Black" : "White";
    text.textContent = `${winner} wins by checkmate`;
    statusElement.classList.add("active");
  } else if (gameState.status === "stalemate") {
    text.textContent = "Stalemate — the game is a draw";
    statusElement.classList.add("alert");
  } else if (gameState.status === "draw") {
    text.textContent = "Draw";
    statusElement.classList.add("alert");
  } else if (gameState.check) {
    text.textContent = `${capitalize(gameState.turn)} is in check`;
    statusElement.classList.add("alert");
  } else if (myColor === "spectator") {
    text.textContent = `Spectating — ${capitalize(gameState.turn)} to move`;
  } else if (gameState.turn === myColor) {
    text.textContent = "Your turn — choose a piece to see its legal moves";
    statusElement.classList.add("active");
  } else {
    text.textContent = `Waiting for ${capitalize(gameState.turn)} to move`;
  }
}

function capitalize(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

const lessonList = document.querySelector("#lesson-list");
lessons.forEach((lesson, index) => {
  const button = document.createElement("button");
  button.className = "lesson-button";
  button.type = "button";
  button.innerHTML = `<span class="lesson-number">${index + 1}</span><span>${escapeHtml(lesson.title)}</span>`;
  button.addEventListener("click", () => {
    document.querySelectorAll(".lesson-button").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
    document.querySelector("#lesson-detail").innerHTML = `<strong>${escapeHtml(lesson.title)}</strong><br>${escapeHtml(lesson.body)}`;
  });
  lessonList.append(button);
});
