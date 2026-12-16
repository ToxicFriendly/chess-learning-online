import os
import random
import re
import threading
from dataclasses import dataclass, field

import chess
from flask import Flask, render_template, request
from flask_socketio import SocketIO, emit, join_room


app = Flask(__name__)
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY") or os.urandom(24)
socketio = SocketIO(app)

ROOM_CODE_PATTERN = re.compile(r"^[A-Z0-9]{4,8}$")
BOT_LEVELS = {"beginner": 0, "intermediate": 1, "advanced": 2}
BOT_MOVE_DELAY = 0.85
PIECE_VALUES = {
    chess.PAWN: 100,
    chess.KNIGHT: 320,
    chess.BISHOP: 330,
    chess.ROOK: 500,
    chess.QUEEN: 900,
    chess.KING: 0,
}
games = {}
games_lock = threading.RLock()


@dataclass
class GameRoom:
    board: chess.Board = field(default_factory=chess.Board)
    players: dict = field(default_factory=dict)
    bot_level: str | None = None


def _game_status(board):
    if board.is_checkmate():
        return "checkmate"
    if board.is_stalemate():
        return "stalemate"
    if board.is_insufficient_material():
        return "draw"
    if board.can_claim_fifty_moves() or board.can_claim_threefold_repetition():
        return "draw"
    return "playing"


def _state(room):
    board = room.board
    status = _game_status(board)
    players = {
        player["color"]: player["name"]
        for player in room.players.values()
        if player["color"] in ("white", "black")
    }
    if room.bot_level:
        players["black"] = f"Chessly Bot ({room.bot_level.title()})"
    return {
        "fen": board.fen(),
        "turn": "white" if board.turn == chess.WHITE else "black",
        "legal_moves": [move.uci() for move in board.legal_moves],
        "check": board.is_check(),
        "status": status,
        "result": board.result() if status != "playing" else None,
        "players": players,
    }


def _evaluate_board(board, perspective):
    if board.is_checkmate():
        return -100000 if board.turn == perspective else 100000
    if board.is_stalemate() or board.is_insufficient_material():
        return 0

    score = 0
    for piece in board.piece_map().values():
        value = PIECE_VALUES[piece.piece_type]
        score += value if piece.color == perspective else -value
    return score


def _search(board, depth, perspective, alpha, beta):
    if depth == 0 or board.is_game_over():
        return _evaluate_board(board, perspective)

    maximizing = board.turn == perspective
    best_score = float("-inf") if maximizing else float("inf")
    for move in list(board.legal_moves):
        board.push(move)
        score = _search(board, depth - 1, perspective, alpha, beta)
        board.pop()
        if maximizing:
            best_score = max(best_score, score)
            alpha = max(alpha, best_score)
        else:
            best_score = min(best_score, score)
            beta = min(beta, best_score)
        if beta <= alpha:
            break
    return best_score


def _choose_bot_move(board, level):
    legal_moves = list(board.legal_moves)
    if level == "beginner":
        return random.choice(legal_moves)

    depth = BOT_LEVELS[level]
    best_score = float("-inf")
    best_moves = []
    for move in legal_moves:
        board.push(move)
        score = _search(board, depth - 1, chess.BLACK, float("-inf"), float("inf"))
        board.pop()
        if score > best_score:
            best_score = score
            best_moves = [move]
        elif score == best_score:
            best_moves.append(move)
    return random.choice(best_moves)


def _apply_move(board, move, mover):
    detail = {
        "san": board.san(move),
        "from": chess.square_name(move.from_square),
        "to": chess.square_name(move.to_square),
        "capture": board.is_capture(move),
        "castling": board.is_castling(move),
        "promotion": move.promotion is not None,
        "mover": mover,
    }
    board.push(move)
    detail["check"] = board.is_check()
    detail["checkmate"] = board.is_checkmate()
    return detail


def _send_state(room_code, room):
    socketio.emit("game_state", _state(room), to=room_code)


@app.get("/")
def home():
    return render_template("index.html")


@app.get("/health")
def health():
    return {"status": "ok"}


@socketio.on("join_game")
def join_game(data):
    data = data if isinstance(data, dict) else {}
    room_code = str(data.get("room", "")).strip().upper()
    name = str(data.get("name", "")).strip()
    name = re.sub(r"[\x00-\x1f\x7f]", "", name)[:20] or "Guest"

    if not ROOM_CODE_PATTERN.fullmatch(room_code):
        emit("join_error", {"message": "Room codes must be 4–8 letters or numbers."})
        return

    is_bot_game = data.get("bot") is True
    bot_level = str(data.get("bot_level", "beginner")).lower()
    if is_bot_game and bot_level not in BOT_LEVELS:
        emit("join_error", {"message": "Choose a valid bot strength."})
        return

    with games_lock:
        room = games.setdefault(room_code, GameRoom())
        if is_bot_game:
            if room.players or room.bot_level:
                emit("join_error", {"message": "That room is already in use. Try creating another."})
                return
            room.bot_level = bot_level
        occupied = {player["color"] for player in room.players.values()}
        if room.bot_level:
            occupied.add("black")
        color = next((side for side in ("white", "black") if side not in occupied), None)
        room.players[request.sid] = {"name": name, "color": color or "spectator"}

    join_room(room_code)
    emit("joined_game", {"room": room_code, "color": color or "spectator", "name": name})
    _send_state(room_code, room)
    socketio.emit(
        "room_notice",
        {"message": f"{name} joined as {color or 'a spectator'}."},
        to=room_code,
        include_self=False,
    )


@socketio.on("make_move")
def make_move(data):
    data = data if isinstance(data, dict) else {}
    room_code = str(data.get("room", "")).strip().upper()
    uci = str(data.get("move", ""))

    with games_lock:
        room = games.get(room_code)
        player = room.players.get(request.sid) if room else None
        if room is None or player is None or player["color"] == "spectator":
            emit("move_error", {"message": "Join a game as a player before moving."})
            return
        board = room.board
        expected_color = "white" if board.turn == chess.WHITE else "black"
        if player["color"] != expected_color:
            emit("move_error", {"message": "It is not your turn."})
            return
        try:
            move = chess.Move.from_uci(uci)
        except ValueError:
            emit("move_error", {"message": "That move is not valid."})
            return
        if move not in board.legal_moves:
            emit("move_error", {"message": "That move is not legal."})
            return

        detail = _apply_move(board, move, player["color"])
        expected_fen = (
            board.fen()
            if room.bot_level and board.turn == chess.BLACK and not board.is_game_over()
            else None
        )

    socketio.emit("move_played", detail, to=room_code)
    _send_state(room_code, room)
    if expected_fen is None:
        return

    socketio.sleep(BOT_MOVE_DELAY)
    with games_lock:
        room = games.get(room_code)
        if (
            room is None
            or not room.bot_level
            or room.board.fen() != expected_fen
            or room.board.turn != chess.BLACK
            or room.board.is_game_over()
        ):
            return
        bot_move = _choose_bot_move(room.board, room.bot_level)
        bot_detail = _apply_move(room.board, bot_move, "black")

    socketio.emit("move_played", bot_detail, to=room_code)
    _send_state(room_code, room)


@socketio.on("new_game")
def new_game(data):
    data = data if isinstance(data, dict) else {}
    room_code = str(data.get("room", "")).strip().upper()
    with games_lock:
        room = games.get(room_code)
        player = room.players.get(request.sid) if room else None
        if room is None or player is None or player["color"] == "spectator":
            emit("move_error", {"message": "Only players can start a new game."})
            return
        room.board.reset()
    socketio.emit("room_notice", {"message": "A new game has started."}, to=room_code)
    _send_state(room_code, room)


@socketio.on("disconnect")
def on_disconnect():
    with games_lock:
        for room_code, room in list(games.items()):
            player = room.players.pop(request.sid, None)
            if player:
                _send_state(room_code, room)
                socketio.emit(
                    "room_notice",
                    {"message": f"{player['name']} disconnected."},
                    to=room_code,
                )


if __name__ == "__main__":
    socketio.run(
        app,
        host="0.0.0.0",
        port=int(os.environ.get("PORT", "5000")),
        allow_unsafe_werkzeug=True,
    )
