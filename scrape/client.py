"""Minimal client for lms17.tvu.ac.ir student panel."""
import json
import os
import time

import requests
import urllib3

urllib3.disable_warnings()

BASE = "https://lms17.tvu.ac.ir"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
COOKIE_FILE = os.path.join(os.path.dirname(__file__), "cookies.json")


class Client:
    def __init__(self, user=None, pw=None):
        self.s = requests.Session()
        self.s.verify = False
        self.s.headers.update({"User-Agent": UA, "Accept-Language": "fa-IR,fa;q=0.9,en;q=0.7"})
        if os.path.exists(COOKIE_FILE):
            self.s.cookies.update(json.load(open(COOKIE_FILE)))
        if "student-login-session" not in self.s.cookies:
            self.login(user, pw)

    def login(self, user, pw):
        self.s.get(BASE + "/login", timeout=30)
        r = self.s.post(BASE + "/login",
                        data={"username": user, "password": pw, "login": "true"},
                        allow_redirects=False, timeout=30)
        if r.status_code not in (301, 302, 303):
            raise RuntimeError(f"login failed: {r.status_code} {r.text[:300]}")
        json.dump({c.name: c.value for c in self.s.cookies}, open(COOKIE_FILE, "w"))

    def get(self, path, **kw):
        url = path if path.startswith("http") else BASE + path
        r = self.s.get(url, timeout=40, allow_redirects=True, **kw)
        time.sleep(0.4)
        return r

    def post(self, path, data=None, **kw):
        url = path if path.startswith("http") else BASE + path
        r = self.s.post(url, data=data, timeout=40, allow_redirects=True, **kw)
        time.sleep(0.4)
        return r
