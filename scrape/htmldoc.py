"""Tiny DOM for the saved LMS pages: enough to walk tables, cards and badges."""

from html.parser import HTMLParser

VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link",
        "meta", "param", "source", "track", "wbr"}


class Node:
    __slots__ = ("tag", "attrs", "children", "parent", "data")

    def __init__(self, tag="", attrs=None, parent=None, data=""):
        self.tag = tag
        self.attrs = dict(attrs or {})
        self.children = []
        self.parent = parent
        self.data = data

    def __repr__(self):
        return f"<{self.tag} {self.attrs.get('class', '')}>"

    def text(self, sep=" "):
        out = []

        def walk(n):
            if n.tag == "#text":
                out.append(n.data)
                return
            if n.tag in ("script", "style"):
                return
            if n.tag == "br":
                out.append("\n")
            for c in n.children:
                walk(c)
        walk(self)
        lines = [ln.strip() for ln in "".join(out).split("\n")]
        return "\n".join(ln for ln in lines if ln)

    def find_all(self, tag=None, cls=None, **attrs):
        want = {k.replace("_", "-"): v for k, v in attrs.items()}
        found = []

        def walk(n):
            if n.tag == tag or tag is None:
                ok = True
                if cls:
                    classes = n.attrs.get("class", "").split()
                    ok = all(c in classes for c in (cls if isinstance(cls, list) else [cls]))
                if ok and all(n.attrs.get(k) == v for k, v in want.items()):
                    found.append(n)
            for c in n.children:
                walk(c)
        walk(self)
        return found

    def find(self, tag=None, cls=None, **attrs):
        res = self.find_all(tag, cls, **attrs)
        return res[0] if res else None


class Builder(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("#root")
        self.cur = self.root

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs, self.cur)
        self.cur.children.append(node)
        if tag not in VOID:
            self.cur = node

    def handle_endtag(self, tag):
        n = self.cur
        while n is not self.root and n.tag != tag:
            n = n.parent
        if n is not self.root:
            self.cur = n.parent

    def handle_data(self, data):
        if data.strip():
            self.cur.children.append(Node("#text", parent=self.cur, data=data))


def parse(html):
    b = Builder()
    b.feed(html)
    return b.root


def table_rows(table):
    """-> (headers, rows) where each row is a list of {'text':..., 'links':[href]}."""
    head = table.find("thead")
    headers = []
    if head:
        for th in head.find_all("th"):
            headers.append(th.text())
    rows = []
    body = table.find("tbody") or table
    for tr in body.find_all("tr"):
        if head and tr.parent is head:
            continue
        cells = []
        for td in tr.children:
            if td.tag not in ("td", "th"):
                continue
            cells.append({"text": td.text(),
                          "links": [a.attrs.get("href", "") for a in td.find_all("a")]})
        if cells:
            rows.append(cells)
    return headers, rows


def tables(root):
    return root.find_all("table")
