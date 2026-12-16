import time
import unittest

import chess

from app import BOT_MOVE_DELAY, app, games, games_lock, socketio


class ChessAppTests(unittest.TestCase):
    def setUp(self):
        app.config["TESTING"] = True
        with games_lock:
            games.clear()
        self.client = app.test_client()

    def test_homepage_and_health_endpoint(self):
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertIn(b"Learn as you play", response.data)
        self.assertIn(b"Play against a bot", response.data)
        self.assertIn(b"Piece colors", response.data)
        self.assertIn(b"Dark mode", response.data)
        self.assertEqual(self.client.get("/health").json, {"status": "ok"})

    def test_players_can_join_and_make_legal_moves(self):
        white = socketio.test_client(app)
        black = socketio.test_client(app)
        white.emit("join_game", {"room": "TEST42", "name": "White"})
        black.emit("join_game", {"room": "TEST42", "name": "Black"})
        white_join = next(event for event in white.get_received() if event["name"] == "joined_game")
        black_join = next(event for event in black.get_received() if event["name"] == "joined_game")
        self.assertEqual(white_join["args"][0]["color"], "white")
        self.assertEqual(black_join["args"][0]["color"], "black")

        white.emit("make_move", {"room": "TEST42", "move": "e2e4"})
        with games_lock:
            room = games["TEST42"]
            self.assertEqual(room.board.peek(), chess.Move.from_uci("e2e4"))
            self.assertFalse(room.board.turn)

        white.disconnect()
        black.disconnect()

    def test_rejects_out_of_turn_and_illegal_moves(self):
        white = socketio.test_client(app)
        black = socketio.test_client(app)
        white.emit("join_game", {"room": "RULES", "name": "White"})
        black.emit("join_game", {"room": "RULES", "name": "Black"})
        black.get_received()
        white.get_received()

        black.emit("make_move", {"room": "RULES", "move": "e7e5"})
        error = next(event for event in black.get_received() if event["name"] == "move_error")
        self.assertIn("not your turn", error["args"][0]["message"].lower())

        white.emit("make_move", {"room": "RULES", "move": "e2e5"})
        error = next(event for event in white.get_received() if event["name"] == "move_error")
        self.assertIn("not legal", error["args"][0]["message"].lower())
        with games_lock:
            self.assertEqual(len(games["RULES"].board.move_stack), 0)
        white.disconnect()
        black.disconnect()

    def test_invalid_room_code_is_rejected(self):
        player = socketio.test_client(app)
        player.emit("join_game", {"room": "bad!", "name": "Guest"})
        error = next(event for event in player.get_received() if event["name"] == "join_error")
        self.assertIn("Room codes", error["args"][0]["message"])
        player.disconnect()

    def test_new_game_resets_board(self):
        player = socketio.test_client(app)
        player.emit("join_game", {"room": "RESET", "name": "Guest"})
        player.get_received()
        player.emit("make_move", {"room": "RESET", "move": "e2e4"})
        player.get_received()
        player.emit("new_game", {"room": "RESET"})
        with games_lock:
            self.assertEqual(games["RESET"].board, chess.Board())
        player.disconnect()

    def test_spectator_cannot_reset_game(self):
        white = socketio.test_client(app)
        black = socketio.test_client(app)
        spectator = socketio.test_client(app)
        for client, name in ((white, "White"), (black, "Black"), (spectator, "Spectator")):
            client.emit("join_game", {"room": "WATCH", "name": name})
            client.get_received()

        white.emit("make_move", {"room": "WATCH", "move": "e2e4"})
        white.get_received()
        black.get_received()
        spectator.get_received()
        spectator.emit("new_game", {"room": "WATCH"})

        error = next(event for event in spectator.get_received() if event["name"] == "move_error")
        self.assertIn("Only players", error["args"][0]["message"])
        with games_lock:
            self.assertEqual(len(games["WATCH"].board.move_stack), 1)

        white.disconnect()
        black.disconnect()
        spectator.disconnect()

    def test_bot_plays_a_legal_reply(self):
        player = socketio.test_client(app)
        player.emit(
            "join_game",
            {"room": "BOT123", "name": "Player", "bot": True, "bot_level": "beginner"},
        )
        joined = next(event for event in player.get_received() if event["name"] == "joined_game")
        self.assertEqual(joined["args"][0]["color"], "white")

        started = time.monotonic()
        player.emit("make_move", {"room": "BOT123", "move": "e2e4"})
        elapsed = time.monotonic() - started
        events = player.get_received()
        moves = [event["args"][0] for event in events if event["name"] == "move_played"]
        state = next(event["args"][0] for event in events if event["name"] == "game_state")
        self.assertGreaterEqual(elapsed, BOT_MOVE_DELAY * 0.9)
        self.assertEqual(len(moves), 2)
        self.assertEqual(moves[1]["mover"], "black")
        self.assertIn("Chessly Bot", state["players"]["black"])

        with games_lock:
            board = games["BOT123"].board
            self.assertEqual(len(board.move_stack), 2)
            self.assertTrue(board.turn)
        player.disconnect()

    def test_invalid_bot_level_is_rejected(self):
        player = socketio.test_client(app)
        player.emit(
            "join_game",
            {"room": "BOTBAD", "name": "Player", "bot": True, "bot_level": "impossible"},
        )
        error = next(event for event in player.get_received() if event["name"] == "join_error")
        self.assertIn("bot strength", error["args"][0]["message"])
        player.disconnect()

    def test_stronger_bots_also_make_legal_replies(self):
        for level, room_code in (("intermediate", "BOTINT"), ("advanced", "BOTADV")):
            with self.subTest(level=level):
                player = socketio.test_client(app)
                player.emit(
                    "join_game",
                    {"room": room_code, "name": "Player", "bot": True, "bot_level": level},
                )
                player.get_received()
                player.emit("make_move", {"room": room_code, "move": "e2e4"})
                events = player.get_received()
                self.assertEqual(
                    len([event for event in events if event["name"] == "move_played"]),
                    2,
                )
                with games_lock:
                    board = games[room_code].board
                    self.assertEqual(len(board.move_stack), 2)
                    self.assertTrue(board.turn)
                player.disconnect()


if __name__ == "__main__":
    unittest.main()
