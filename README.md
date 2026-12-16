# Chessly

A small, browser-based chess app for playing a friend online and learning the basics as you play. Games are validated on the Python server with `python-chess`; the interface includes legal-move highlighting, move feedback, and short beginner lessons.

## Run locally

Requires Python 3.10 or newer.

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python app.py
```

Open <http://localhost:5000> and choose **Play against a bot** to practice solo. You can also create a room and share its invite link with another player. Bot strengths range from random beginner moves to a simple material-aware search, with a short pause before each bot reply. Use **Appearance** in the top bar to switch themes or piece colors; these preferences are saved in your browser. For online play beyond your own computer, run the app on a publicly reachable Python host and share that host's invite link. Room state is held in memory, so restarting the app ends active games; there are no accounts or persistent game records.

## Tests

```powershell
python -m unittest discover -s tests -v
```

## Notes

- The server checks every move against the official chess rules.
- A room supports two players; additional visitors can watch.
- This is a learning aid, not a chess engine: it teaches piece movement, king safety, and basic tactics but does not analyze positions.
