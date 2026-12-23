#!/usr/bin/env python3
"""
《我爱小田杯2.0》腾讯文档云端同步脚本（纯 Python 标准库，零外部依赖）
适用于 GitHub Actions 定时自动同步 & 本地 Python 运行。
"""

import base64
import datetime
import json
import os
import re
import struct
import sys
import urllib.request
import zlib
from pathlib import Path

DOC_ID = os.environ.get("TENCENT_DOC_ID", "DRVV1d3FuakpSTFBr")
DOC_URL = f"https://docs.qq.com/sheet/{DOC_ID}"
ROOT_DIR = Path(__file__).resolve().parent.parent
AVATAR_DIR = ROOT_DIR / "assets" / "avatars"


# ---------------- Protobuf Wire-Format Decoder ----------------
def decode_pb(data: bytes):
    if not data:
        return []
    pos = 0
    end = len(data)
    fields = []
    while pos < end:
        tag, pos = read_varint(data, pos, end)
        if tag is None:
            return None
        field_num = tag >> 3
        wire_type = tag & 7
        if field_num <= 0 or field_num > 100000:
            return None
        if wire_type == 0:
            val, pos = read_varint(data, pos, end)
            if val is None:
                return None
            fields.append((field_num, 0, val))
        elif wire_type == 1:
            if pos + 8 > end:
                return None
            val = data[pos : pos + 8]
            pos += 8
            fields.append((field_num, 1, val))
        elif wire_type == 2:
            length, pos = read_varint(data, pos, end)
            if length is None or pos + length > end:
                return None
            val = data[pos : pos + length]
            pos += length
            fields.append((field_num, 2, val))
        elif wire_type == 5:
            if pos + 4 > end:
                return None
            val = data[pos : pos + 4]
            pos += 4
            fields.append((field_num, 5, val))
        else:
            return None
    return fields


def read_varint(data: bytes, pos: int, end: int):
    val = 0
    shift = 0
    while pos < end:
        b = data[pos]
        pos += 1
        val |= (b & 0x7F) << shift
        if (b & 0x80) == 0:
            return val, pos
        shift += 7
        if shift > 63:
            return None, pos
    return None, pos


def first_varint(b: bytes) -> int:
    if not b:
        return 0
    sub = decode_pb(b)
    if sub and sub[0][1] == 0:
        return int(sub[0][2])
    return 0


def is_likely_utf8(b: bytes) -> bool:
    if not b:
        return False
    try:
        s = b.decode("utf-8")
        return all((ord(c) >= 32 or c in "\n\r\t") for c in s)
    except UnicodeDecodeError:
        return False


def extract_rich_text(data: bytes) -> str:
    parts = []

    def walk(buf: bytes):
        fs = decode_pb(buf)
        if not fs:
            return
        for num, wt, val in fs:
            if wt == 2 and val:
                if num == 1 and is_likely_utf8(val):
                    sub = decode_pb(val)
                    if sub is None or len(val) < 3:
                        parts.append(val.decode("utf-8"))
                    else:
                        before = len(parts)
                        walk(val)
                        if len(parts) == before:
                            parts.append(val.decode("utf-8"))
                else:
                    walk(val)

    walk(data)
    return "".join(parts)


# ---------------- HTTP & Sheet Parser ----------------
def fetch_bytes(url: str, referer: str = DOC_URL) -> bytes:
    req = urllib.request.Request(
        url,
        headers={
            "Referer": referer,
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        },
    )
    with urllib.request.urlopen(req, timeout=25) as resp:
        return resp.read()


def parse_opendoc_sheet(tab_id: str, token: str):
    api_url = (
        f"https://docs.qq.com/dop-api/opendoc?u=&noEscape=1&enableSmartsheetSplit=1"
        f"&tab={tab_id}&startrow=0&endrow=255&needSheetState=1&sliceStates=1"
        f"&block_end_col=63&block_end_row=255&block_start_col=0&block_start_row=0"
        f"&id={DOC_ID}&normal=1&outformat=1&wb=1&nowb=0&callback=clientVarsCallback"
        f"&xsrf=&t={token}"
    )
    raw = fetch_bytes(api_url).decode("utf-8", errors="replace")
    json_str = re.sub(r"^clientVarsCallback\(", "", raw)
    json_str = re.sub(r"\);?\s*$", "", json_str)
    obj = json.loads(json_str)
    ccv = obj["clientVars"]["collab_client_vars"]

    tabs = []
    for h in ccv.get("header") or []:
        if isinstance(h, dict) and h.get("d"):
            tabs.extend(h["d"])

    cells = {}
    max_r = 0
    max_c = 0

    text_arr = (ccv.get("initialAttributedText") or {}).get("text") or []
    if text_arr and isinstance(text_arr[0], dict):
        bds = text_arr[0].get("block_datas") or []
        if bds and bds[0].get("related_sheet"):
            rs_bytes = zlib.decompress(base64.b64decode(bds[0]["related_sheet"]))
            top = decode_pb(rs_bytes)
            root = decode_pb(top[0][2])

            grids = []
            for num, wt, val in root:
                if num == 5 and wt == 2:
                    sf = decode_pb(val)
                    if sf and len(sf) >= 2 and sf[0][1] == 0 and sf[0][2] == 18:
                        g = decode_pb(sf[1][2])
                        if g:
                            grids.append(g)

            for grid in grids:
                f5_item = next((val for num, wt, val in grid if num == 5 and wt == 2), None)
                if not f5_item:
                    continue
                f5_fields = decode_pb(f5_item)
                strings = []
                rich_strings = []
                numbers = []
                formulas = []
                for num, wt, val in f5_fields:
                    if num == 1 and wt == 2:
                        sf = decode_pb(val)
                        strings.append(sf[0][2].decode("utf-8") if sf else "")
                    elif num == 2 and wt == 2:
                        rich_strings.append(extract_rich_text(val))
                    elif num == 3 and wt == 2:
                        nf = decode_pb(val)
                        numbers.append(struct.unpack("<d", nf[0][2])[0] if nf else 0.0)
                    elif num == 4 and wt == 2:
                        formulas.append(val)

                def resolve_num(idx: int) -> float:
                    if idx < 129:
                        return float(idx)
                    ni = idx - 129
                    return numbers[ni] if 0 <= ni < len(numbers) else 0.0

                for num, wt, val in grid:
                    if num != 6 or wt != 2:
                        continue
                    cf = decode_pb(val)
                    row = 0
                    col = 0
                    payload = None
                    for cn, cwt, cval in cf:
                        if cn == 1 and cwt == 0:
                            row = int(cval)
                        elif cn == 2 and cwt == 0:
                            col = int(cval)
                        elif cn == 3 and cwt == 2:
                            payload = cval
                    if not payload:
                        continue

                    pf = decode_pb(payload)
                    t = 0
                    v_idx = 0
                    img = None
                    for pn, pwt, pval in pf:
                        if pn == 1 and pwt == 0:
                            t = int(pval)
                        elif pn == 2 and pwt == 2:
                            v_idx = first_varint(pval)
                        elif pn == 17 and pwt == 2:
                            s = pval.decode("utf-8", errors="ignore")
                            m = re.search(r'https?://[^"]+', s)
                            if m:
                                img = m.group(0)

                    cell_val = None
                    if t == 2:
                        cell_val = resolve_num(v_idx)
                    elif t == 4:
                        cell_val = strings[v_idx] if v_idx < len(strings) else ""
                    elif t == 3:
                        cell_val = rich_strings[v_idx] if v_idx < len(rich_strings) else ""
                    elif t == 5 and v_idx < len(formulas):
                        f4f = decode_pb(formulas[v_idx])
                        cv = next((v for n, w, v in f4f if n == 1 and w == 2), None)
                        if cv:
                            cvf = decode_pb(cv)
                            ct = 0
                            ci = 0
                            for zn, zwt, zval in cvf:
                                if zn == 1 and zwt == 0:
                                    ct = int(zval)
                                elif zn == 3 and zwt == 2:
                                    ci = first_varint(zval)
                            if ct == 1 and ci < len(strings):
                                cell_val = strings[ci]
                            elif ct == 2:
                                cell_val = resolve_num(ci)
                            elif ct == 4:
                                cell_val = ci == 1

                    if cell_val is not None or img is not None:
                        max_r = max(max_r, row)
                        max_c = max(max_c, col)
                        cells[(row, col)] = {"val": cell_val, "img": img}

    return {"tabs": tabs, "cells": cells, "maxR": max_r, "maxC": max_c}


def get_cell(cells, r, c, default=None):
    item = cells.get((r, c))
    if item and item["val"] is not None:
        return item["val"]
    return default


def get_img(cells, r, c):
    item = cells.get((r, c))
    return item["img"] if item else None


def format_excel_date(val):
    if isinstance(val, (int, float)):
        d = float(val)
        if 40000 < d < 60000:
            dt = datetime.date(1899, 12, 30) + datetime.timedelta(days=int(round(d)))
            return {"short": f"{dt.month}.{dt.day}", "iso": dt.isoformat(), "isDate": True}
        return {"short": f"Day{int(d)}", "iso": None, "isDate": False}
    s = str(val).strip()
    return {"short": s, "iso": None, "isDate": bool(re.match(r"^\d{1,2}\.\d{1,2}", s))}


def main():
    AVATAR_DIR.mkdir(parents=True, exist_ok=True)
    print(f"[1/6] Fetching {DOC_URL} ...")
    html = fetch_bytes(DOC_URL).decode("utf-8", errors="replace")
    m_title = re.search(r"<title>(.*?)</title>", html)
    doc_title = m_title.group(1) if m_title else "《我爱小田杯2.0》信息大全指北"
    m_tok = re.search(r'opendoc\?[^"\'\s<>]*?[&;]t=([a-zA-Z0-9]+)', html)
    token = m_tok.group(1) if m_tok else str(int(datetime.datetime.now().timestamp() * 1000))

    print("[2/6] Parsing sheet list & 规则 ...")
    rules_sheet = parse_opendoc_sheet("000002", token)
    all_tabs = rules_sheet["tabs"]
    tab_by_name = {tb["name"]: tb["id"] for tb in all_tabs if "name" in tb and "id" in tb}

    tab_id_prizes = tab_by_name.get("奖品一览", "000003")
    tab_id_athletes = tab_by_name.get("运动员介绍", "000001")
    tab_id_board = tab_by_name.get("积分总看板", "000004")

    # Parse 规则
    rule_title = str(get_cell(rules_sheet["cells"], 0, 0, "我爱小田杯2.0"))
    rule_sections = []
    cur_sec = None
    disclaimer = ""
    for r in range(1, rules_sheet["maxR"] + 1):
        c0 = get_cell(rules_sheet["cells"], r, 0)
        c1 = get_cell(rules_sheet["cells"], r, 1)
        c2 = get_cell(rules_sheet["cells"], r, 2)
        s0 = str(c0).strip() if c0 is not None else ""
        s1 = str(c1).strip() if c1 is not None else ""
        s2 = str(c2).strip() if c2 is not None else ""
        if not s0 and not s1 and not s2:
            continue
        if s0.startswith("免责声明"):
            disclaimer = s0
            continue
        if s0 and not s1 and not s2:
            cur_sec = {"title": s0, "items": []}
            rule_sections.append(cur_sec)
        elif cur_sec is not None:
            if s0 or s1:
                code_str = f"{round(float(c0), 2):.1f}" if isinstance(c0, float) else s0
                cur_sec["items"].append({"code": code_str, "label": s1, "lines": [s2] if s2 else []})
            elif s2 and cur_sec["items"]:
                cur_sec["items"][-1]["lines"].append(s2)

    print("[3/6] Fetching 奖品一览 & 运动员介绍 ...")
    prizes_sheet = parse_opendoc_sheet(tab_id_prizes, token)
    prizes = []
    for r in range(1, prizes_sheet["maxR"] + 1):
        name = str(get_cell(prizes_sheet["cells"], r, 0, "")).strip()
        if not name:
            continue
        prizes.append(
            {
                "name": name,
                "quantity": str(get_cell(prizes_sheet["cells"], r, 1, "")).strip(),
                "method": str(get_cell(prizes_sheet["cells"], r, 2, "")).strip(),
                "sponsor": str(get_cell(prizes_sheet["cells"], r, 3, "")).strip(),
            }
        )

    athletes_sheet = parse_opendoc_sheet(tab_id_athletes, token)
    bios_by_id = {}
    athlete_img_by_id = {}
    for r in range(2, athletes_sheet["maxR"] + 1):
        aid_raw = get_cell(athletes_sheet["cells"], r, 1)
        wx = str(get_cell(athletes_sheet["cells"], r, 3, "")).strip()
        if aid_raw is None or not wx:
            continue
        aid = int(round(float(aid_raw)))
        bios_by_id[aid] = str(get_cell(athletes_sheet["cells"], r, 5, "")).strip()
        img = get_img(athletes_sheet["cells"], r, 2)
        if img:
            athlete_img_by_id[aid] = img

    print("[4/6] Fetching 积分总看板 ...")
    board_sheet = parse_opendoc_sheet(tab_id_board, token)
    day_cols = []
    active_days = []
    planned_days = []
    latest_iso = ""
    for c in range(26, board_sheet["maxC"] + 1):
        hdr = get_cell(board_sheet["cells"], 2, c)
        if hdr is None:
            continue
        info = format_excel_date(hdr)
        day_cols.append({"col": c, "label": info["short"], "iso": info["iso"], "isDate": info["isDate"]})
        planned_days.append(info["short"])
        if info["isDate"]:
            active_days.append(info["short"])
            if info["iso"]:
                latest_iso = info["iso"]

    players = []
    avatar_urls = {}
    for r in range(3, board_sheet["maxR"] + 1):
        id_val = get_cell(board_sheet["cells"], r, 1)
        wx = str(get_cell(board_sheet["cells"], r, 3, "")).strip()
        short_name = str(get_cell(board_sheet["cells"], r, 4, "")).strip()
        if id_val is None or isinstance(id_val, str) or not wx or wx == "0":
            continue
        pid = int(round(float(id_val)))
        img_url = get_img(board_sheet["cells"], r, 2) or athlete_img_by_id.get(pid)
        if img_url:
            avatar_urls[pid] = img_url

        daily_map = {}
        for dc in day_cols:
            dv = float(get_cell(board_sheet["cells"], r, dc["col"], 0) or 0)
            if dc["isDate"] or dv != 0:
                daily_map[dc["label"]] = dv
                if dc["isDate"] and dc["label"] not in active_days:
                    active_days.append(dc["label"])

        players.append(
            {
                "id": pid,
                "avatar": f"assets/avatars/player_{pid}.png" if img_url else None,
                "wechatName": wx,
                "shortName": short_name,
                "bio": bios_by_id.get(pid, ""),
                "winRate": float(get_cell(board_sheet["cells"], r, 5, 0) or 0),
                "prize": float(get_cell(board_sheet["cells"], r, 6, 0) or 0),
                "sponsor": float(get_cell(board_sheet["cells"], r, 7, 0) or 0),
                "profit": float(get_cell(board_sheet["cells"], r, 8, 0) or 0),
                "totalScore": float(get_cell(board_sheet["cells"], r, 9, 0) or 0),
                "matchScore": float(get_cell(board_sheet["cells"], r, 10, 0) or 0),
                "win4Plus1": float(get_cell(board_sheet["cells"], r, 11, 0) or 0),
                "lose4Plus1": float(get_cell(board_sheet["cells"], r, 12, 0) or 0),
                "matches": int(round(float(get_cell(board_sheet["cells"], r, 13, 0) or 0))),
                "wins": int(round(float(get_cell(board_sheet["cells"], r, 14, 0) or 0))),
                "losses": int(round(float(get_cell(board_sheet["cells"], r, 15, 0) or 0))),
                "rampages": int(round(float(get_cell(board_sheet["cells"], r, 16, 0) or 0))),
                "doubles": int(round(float(get_cell(board_sheet["cells"], r, 17, 0) or 0))),
                "doubleSuccessRate": float(get_cell(board_sheet["cells"], r, 18, 0) or 0),
                "scoreEfficiency": float(get_cell(board_sheet["cells"], r, 19, 0) or 0),
                "kills": int(round(float(get_cell(board_sheet["cells"], r, 21, 0) or 0))),
                "deaths": int(round(float(get_cell(board_sheet["cells"], r, 22, 0) or 0))),
                "assists": int(round(float(get_cell(board_sheet["cells"], r, 23, 0) or 0))),
                "kda": float(get_cell(board_sheet["cells"], r, 24, 0) or 0),
                "dailyScores": daily_map,
                "activeDays": 0,
            }
        )

    print("[5/6] Scanning & fetching match detail sheets ...")
    in_range = False
    match_tabs = []
    for tb in all_tabs:
        nm = tb.get("name", "")
        if nm == ">>start":
            in_range = True
            continue
        if nm == ">>end":
            break
        if in_range and (not re.match(r"^\d+$", nm) or nm in active_days):
            match_tabs.append(tb)

    match_days = []
    active_days_by_name = {p["shortName"]: set() for p in players}
    total_matches = 0

    for mt in match_tabs:
        ms = parse_opendoc_sheet(mt["id"], token)
        day_matches = []
        for r in range(0, ms["maxR"] + 1):
            tag = str(get_cell(ms["cells"], r, 0, "")).strip()
            m_tag = re.match(r"^场(\d+)$", tag)
            if not m_tag:
                continue
            match_no = int(m_tag.group(1))
            ta_row = r + 2
            tb_row = r + 8

            def read_team_players(start_row):
                res = []
                for pr in range(start_row + 1, start_row + 6):
                    pn = str(get_cell(ms["cells"], pr, 1, "")).strip()
                    if pn:
                        res.append(
                            {
                                "name": pn,
                                "result": str(get_cell(ms["cells"], pr, 2, "")).strip(),
                                "kills": int(round(float(get_cell(ms["cells"], pr, 5, 0) or 0))),
                                "deaths": int(round(float(get_cell(ms["cells"], pr, 6, 0) or 0))),
                                "assists": int(round(float(get_cell(ms["cells"], pr, 7, 0) or 0))),
                                "rampage": int(round(float(get_cell(ms["cells"], pr, 8, 0) or 0))),
                                "baseScore": float(get_cell(ms["cells"], pr, 9, 0) or 0),
                                "isDouble": int(round(float(get_cell(ms["cells"], pr, 10, 0) or 0))) == 1,
                                "finalScore": float(get_cell(ms["cells"], pr, 11, 0) or 0),
                            }
                        )
                return res

            ta_players = read_team_players(ta_row)
            tb_players = read_team_players(tb_row)
            if ta_players or tb_players:
                for mp in ta_players + tb_players:
                    if mp["name"] in active_days_by_name:
                        active_days_by_name[mp["name"]].add(mt["name"])
                day_matches.append(
                    {
                        "matchNo": match_no,
                        "label": tag,
                        "teamA": {
                            "name": str(get_cell(ms["cells"], ta_row, 1, "队伍A")),
                            "result": str(get_cell(ms["cells"], ta_row, 2, "")),
                            "kills": int(round(float(get_cell(ms["cells"], ta_row, 5, 0) or 0))),
                            "deaths": int(round(float(get_cell(ms["cells"], ta_row, 6, 0) or 0))),
                            "assists": int(round(float(get_cell(ms["cells"], ta_row, 7, 0) or 0))),
                            "players": ta_players,
                        },
                        "teamB": {
                            "name": str(get_cell(ms["cells"], tb_row, 1, "队伍B")),
                            "result": str(get_cell(ms["cells"], tb_row, 2, "")),
                            "kills": int(round(float(get_cell(ms["cells"], tb_row, 5, 0) or 0))),
                            "deaths": int(round(float(get_cell(ms["cells"], tb_row, 6, 0) or 0))),
                            "assists": int(round(float(get_cell(ms["cells"], tb_row, 7, 0) or 0))),
                            "players": tb_players,
                        },
                    }
                )
                total_matches += 1

        day_summary = []
        for r in range(3, ms["maxR"] + 1):
            pn = str(get_cell(ms["cells"], r, 14, "")).strip()
            if not pn or pn == "0":
                continue
            m_cnt = int(round(float(get_cell(ms["cells"], r, 19, 0) or 0)))
            if m_cnt > 0:
                day_summary.append(
                    {
                        "name": pn,
                        "totalScore": float(get_cell(ms["cells"], r, 15, 0) or 0),
                        "matchScore": float(get_cell(ms["cells"], r, 16, 0) or 0),
                        "win4": float(get_cell(ms["cells"], r, 17, 0) or 0),
                        "lose4": float(get_cell(ms["cells"], r, 18, 0) or 0),
                        "matches": m_cnt,
                        "wins": int(round(float(get_cell(ms["cells"], r, 20, 0) or 0))),
                        "losses": int(round(float(get_cell(ms["cells"], r, 21, 0) or 0))),
                        "doubles": int(round(float(get_cell(ms["cells"], r, 22, 0) or 0))),
                        "doubleWins": int(round(float(get_cell(ms["cells"], r, 23, 0) or 0))),
                        "kills": int(round(float(get_cell(ms["cells"], r, 25, 0) or 0))),
                        "deaths": int(round(float(get_cell(ms["cells"], r, 26, 0) or 0))),
                        "assists": int(round(float(get_cell(ms["cells"], r, 27, 0) or 0))),
                        "rampages": int(round(float(get_cell(ms["cells"], r, 28, 0) or 0))),
                    }
                )

        if day_matches:
            match_days.append(
                {
                    "tabId": mt["id"],
                    "dateLabel": mt["name"],
                    "matchCount": len(day_matches),
                    "matches": day_matches,
                    "summary": day_summary,
                }
            )

    for p in players:
        p["activeDays"] = len(active_days_by_name.get(p["shortName"], set()))

    print("[6/6] Syncing missing avatars ...")
    dl_ok = 0
    for pid, url in avatar_urls.items():
        dest = AVATAR_DIR / f"player_{pid}.png"
        if dest.exists() and dest.stat().st_size > 200:
            continue
        try:
            img_data = fetch_bytes(url, referer="https://docs.qq.com/")
            if len(img_data) > 200:
                dest.write_bytes(img_data)
                dl_ok += 1
        except Exception as e:
            print(f"  warn: avatar {pid} failed: {e}", file=sys.stderr)

    # 使用北京时间（UTC+8）
    tz_cn = datetime.timezone(datetime.timedelta(hours=8))
    now_str = datetime.datetime.now(tz_cn).strftime("%Y-%m-%d %H:%M:%S")
    sum_sponsor = round(sum(p["sponsor"] for p in players), 2)
    sum_prize = round(sum(p["prize"] for p in players), 2)
    sum_score = round(sum(p["totalScore"] for p in players), 4)

    payload = {
        "meta": {
            "title": "我爱小田杯 2.0",
            "subtitle": "赛事信息大全与积分总看板",
            "fullTitle": doc_title,
            "docId": DOC_ID,
            "sourceUrl": DOC_URL,
            "sheetName": "积分总看板",
            "latestDate": latest_iso or (active_days[-1] if active_days else ""),
            "syncedAt": now_str,
            "prizePool": sum_sponsor,
            "totalSponsor": sum_sponsor,
            "totalPrize": sum_prize,
            "totalNetScore": sum_score,
            "activeMatchDays": active_days,
            "plannedMatchDays": planned_days,
        },
        "players": players,
        "rules": {
            "title": rule_title,
            "sections": rule_sections,
            "disclaimer": disclaimer,
        },
        "prizes": prizes,
        "matchDays": match_days,
    }

    # 仅在核心业务数据发生变化时才覆写（避免无意义空提交），可通过 FORCE_WRITE=1 强制写入
    json_path = ROOT_DIR / "data.json"
    js_path = ROOT_DIR / "data.js"
    force_write = os.environ.get("FORCE_WRITE", "0") == "1"

    def strip_ts(obj):
        c = json.loads(json.dumps(obj))
        if "meta" in c:
            c["meta"].pop("syncedAt", None)
        return c

    if json_path.exists() and not force_write:
        try:
            old_obj = json.loads(json_path.read_text(encoding="utf-8"))
            if strip_ts(old_obj) == strip_ts(payload) and dl_ok == 0:
                print(f"No data changes detected ({len(players)} players, {total_matches} matches). Skip write.")
                return
        except Exception:
            pass

    json_text = json.dumps(payload, ensure_ascii=False, indent=2)
    json_path.write_text(json_text, encoding="utf-8")
    js_content = (
        f"// 《我爱小田杯2.0》全站数据（自动从腾讯文档同步生成）\n"
        f"// 来源：{DOC_URL}\n"
        f"// 同步时间：{now_str}\n\n"
        f"window.TOURNAMENT_DATA = {json_text};\n"
        f"window.SCOREBOARD_DATA = window.TOURNAMENT_DATA;\n"
    )
    js_path.write_text(js_content, encoding="utf-8")
    print(
        f"Synced successfully: {len(players)} players, {len(match_days)} match days "
        f"({total_matches} matches), {len(rule_sections)} rule sections, {len(prizes)} prizes, "
        f"{dl_ok} new avatars."
    )


if __name__ == "__main__":
    main()
