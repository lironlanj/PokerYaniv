"""Convert the legacy Excel (DATA sheet) into data/seed.json for the app.

Usage:  python tools/excel_to_seed.py "Poker Don't Touch.xlsx" data/seed.json
        python tools/excel_to_seed.py "Poker Don't Touch.xlsx" data/past-players.json --past

--past writes only the players who no longer play. The app's import adds them to the
existing sessions and changes nothing else.
"""
import json
import sys
from datetime import datetime

import openpyxl

# DATA sheet: profit column, entries column, id, display name
PLAYERS = [
    ("B", "Q", "yaniv", "יניב"),
    ("C", "R", "shlomi_eli", "שלומי אלי"),
    ("D", "S", "liron", "לירון"),
    ("E", "T", "peled", "פלד"),
    ("F", "U", "aviad", "אביעד"),
    ("H", "W", "yagel", "יגל"),
    ("I", "X", "ofir", "אופיר"),
    ("J", "Y", "nachshon", "נחשון"),
    ("K", "Z", "shlomi_levi", "שלומי לוי"),
    ("L", "AA", "lior", "ליאור"),
]
# Players of the past: shown as inactive. ניר has only entries in the workbook, never a result.
PAST = [("G", "V", "zilo", "זילו"), ("M", "AB", "nir", "ניר")]
WINNER_MAP = {"שלומי": "shlomi_eli", "שלומי2": "shlomi_levi", "שלומי לוי": "shlomi_levi"}
WINNER_MAP.update({name: pid for _, _, pid, name in PLAYERS})
BUY_IN = 50


def num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def main(src, dst, past_only=False):
    columns = PAST if past_only else PLAYERS + PAST
    ws = openpyxl.load_workbook(src, data_only=True)["DATA"]
    games = []
    for r in range(3, ws.max_row + 1):
        date_raw = ws[f"P{r}"].value
        if not date_raw:
            continue
        if isinstance(date_raw, datetime):
            date = date_raw.strftime("%Y-%m-%d")
        else:
            date = datetime.strptime(str(date_raw).strip(), "%d.%m.%y").strftime("%Y-%m-%d")
        results = {}
        for pcol, ecol, pid, _ in columns:
            profit = num(ws[f"{pcol}{r}"].value)
            buyins = num(ws[f"{ecol}{r}"].value)
            if profit is None and not (buyins and (pcol, ecol, pid, _) in PAST):
                continue
            entry = {"profit": profit}
            if buyins is not None:
                entry["buyins"] = int(buyins)
            results[pid] = entry
        if not results:
            continue
        winner_name = (ws[f"N{r}"].value or "").strip()
        guests = num(ws[f"AC{r}"].value)
        game = {
            "id": f"g{int(ws[f'A{r}'].value):04d}",
            "num": int(ws[f"A{r}"].value),
            "date": date,
            "status": "closed",
            "mode": "profit",
            "buyIn": BUY_IN,
            "results": results,
            "winner": WINNER_MAP.get(winner_name),
            # a guest (not a registered player) won the night
            "winnerGuest": None if (not winner_name or winner_name in WINNER_MAP) else winner_name,
            "guestBuyins": int(guests) if guests else 0,
            "guests": [],
        }
        games.append(game)
    players = [{"id": pid, "name": name, "active": (p, e, pid, name) not in PAST} for p, e, pid, name in columns]
    if past_only:
        games = [{k: g[k] for k in ("id", "num", "date", "results")} for g in games]
    seed = {"version": 1, **({"supplement": True} if past_only else {}), "buyIn": BUY_IN, "players": players, "games": games}
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(seed, f, ensure_ascii=False, indent=1)
    print(f"wrote {len(games)} games, {len(players)} players -> {dst}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], "--past" in sys.argv[3:])
