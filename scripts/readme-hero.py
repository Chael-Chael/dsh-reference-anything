"""Render images/readme/hero-{en,zh-CN}.svg with text outlined (GitHub SVGs cannot load fonts).

Needs fonttools and uharfbuzz. Run from the repository root:
  python -X utf8 scripts/readme-hero.py <HankenGrotesk[wght].ttf> <SourceHanSansCN-Regular.otf> <SourceHanSansCN-Bold.otf>
"""
import base64
import re
import sys
from io import BytesIO
from pathlib import Path

import uharfbuzz as hb
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

hanken, han_regular, han_bold = sys.argv[1:4]


def coordinate(n):
    return f'{n:.1f}'.removesuffix('.0')


class Face:
    def __init__(self, path, weight=None):
        font = TTFont(path)
        if weight:
            font = instantiateVariableFont(font, {'wght': weight})
        data = BytesIO()
        font.save(data)
        self.font, self.glyphs, self.names = font, font.getGlyphSet(), font.getGlyphOrder()
        self.upem = font['head'].unitsPerEm
        self.shaper = hb.Font(hb.Face(data.getvalue()))

    def draw(self, value, x, y, size, out):
        buffer = hb.Buffer()
        buffer.add_str(value)
        buffer.guess_segment_properties()
        hb.shape(self.shaper, buffer)
        scale = size / self.upem
        pen = SVGPathPen(self.glyphs, coordinate)
        for info, pos in zip(buffer.glyph_infos, buffer.glyph_positions):
            matrix = (scale, 0, 0, -scale, x + pos.x_offset * scale, y - pos.y_offset * scale)
            self.glyphs[self.names[info.codepoint]].draw(TransformPen(pen, matrix))
            x += pos.x_advance * scale
        out.append(pen.getCommands())
        return x


LATIN = {weight: Face(hanken, weight) for weight in (400, 600, 700)}
HAN = {400: Face(han_regular), 600: Face(han_bold)}
HAN[700] = HAN[600]


def text(value, x, y, size, weight, fill, anchor='start'):
    def run(start):
        paths = []
        for part in re.findall(r'[\u2e80-\u9fff\uff00-\uffef]+|[^\u2e80-\u9fff\uff00-\uffef]+', value):
            face = (HAN if ord(part[0]) >= 0x2E80 else LATIN)[weight]
            start = face.draw(part, start, y, size, paths)
        return start, ''.join(paths)
    if anchor == 'end':
        x -= run(0)[0]
    end, path = run(x)
    return f'<path fill="{fill}" d="{path}"/>', end


def agent(name, x, y, size=34):
    source = Path(f'images/agents/{name}.svg').read_text('utf8')
    match = re.search(r'<svg[^>]*?viewBox="([^"]+)"[^>]*>(.*)</svg>', source, re.S)
    prefix = f'i{int(x)}-{int(y)}-'
    body = re.sub(r'id="', f'id="{prefix}', match[2])
    body = body.replace('url(#', f'url(#{prefix}').replace('href="#', f'href="#{prefix}')
    return f'<svg x="{x}" y="{y}" width="{size}" height="{size}" viewBox="{match[1]}">{body}</svg>'


CLAUDE = re.search(r"^  claude: '(M[^']+)'", Path('src/client/provider-icons.tsx').read_text('utf8'), re.M)[1]


def claude(x, y):
    return f'<svg x="{x}" y="{y}" width="34" height="34" viewBox="-4 -4 32 32"><rect x="-4" y="-4" width="32" height="32" rx="6" fill="#fff"/><path fill="#d97757" d="{CLAUDE}"/></svg>'


COPY = {
    'zh-CN': dict(
        title='dsh-reference-anything：一个 @，引用万物', head=['一个 @', '引用万物'],
        body=['在 DeepSeek Harness 里输入 @，', '直接引用别处的对话和文件。'],
        rows=[('本地 Agent 对话', '38 种来源', '修复登录超时'), ('网页 AI 对话', '9 个平台', '缓存方案讨论'),
              ('文件与网盘', '工作区 · OpenList', 'Q3 复盘.pdf')], ask='继续这个方案'),
    'en': dict(
        title='dsh-reference-anything: one @ for them all', head=['One @ for', 'them all'],
        body=['Type @ in DeepSeek Harness to', 'reference chats and files anywhere.'],
        rows=[('Local agent chats', '38 sources', 'Fix login timeout'), ('Web AI chats', '9 platforms', 'Cache design'),
              ('Files and drives', 'Workspace · OpenList', 'Q3 review.pdf')], ask='build this'),
}
INK, GRAY, BLUE, LINK = '#0f1115', '#61666b', '#4666ff', '#3b6cd9'
logo = base64.b64encode(Path('images/logo-icon.png').read_bytes()).decode()

for lang, copy in COPY.items():
    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1200 500" role="img"><title>{copy["title"]}</title>',
        '<rect width="1200" height="500" rx="28" fill="#eef2ff"/>',
        f'<image x="56" y="48" width="60" height="60" xlink:href="data:image/png;base64,{logo}"/>',
        text('dsh-reference-anything', 130, 87, 28, 600, INK)[0]]
    for i, line in enumerate(copy['head']):
        x = 54
        for part in re.findall(r'@|[^@]+', line):
            path, x = text(part, x, 212 + i * 90, 82, 700, BLUE if part == '@' else INK)
            out.append(path)
    for i, line in enumerate(copy['body']):
        out.append(text(line, 56, 374 + i * 41, 28, 400, '#4a4f57')[0])
    left = 620
    out.append(f'<rect x="{left}" y="40" width="530" height="324" rx="22" fill="#fff" stroke="#d5dcf2"/>')
    for i, (name, meta, sample) in enumerate(copy['rows']):
        y = 52 + i * 102
        if i == 1:
            out.append(f'<rect x="{left + 10}" y="{y}" width="510" height="98" rx="14" fill="#eef1f6"/>')
        out.append(text(name, left + 28, y + 37, 26, 600, INK)[0])
        out.append(text(meta, left + 502, y + 37, 21, 400, GRAY, 'end')[0])
        spots = [left + 26 + j * 42 for j in range(4)]
        if i == 0:
            out += [agent(n, x, y + 52) for n, x in zip(('claude', 'codex', 'cursor', 'gemini'), spots)]
        elif i == 1:
            out += [agent('chatgpt', spots[0], y + 52), claude(spots[1], y + 52), agent('gemini', spots[2], y + 52), agent('kimi', spots[3], y + 52)]
        else:
            out.append(f'<path transform="translate({left + 26} {y + 52})" fill="none" stroke="{LINK}" stroke-width="2.6" stroke-linejoin="round" d="M7 3h13l8 8v20H7zM20 3v8h8"/>')
        out.append(text(sample, left + (204 if i < 2 else 74), y + 77, 23, 400, GRAY)[0])
    out.append(f'<rect x="{left}" y="380" width="530" height="80" rx="22" fill="#fff" stroke="{BLUE}" stroke-width="2.5"/>')
    out.append(agent('chatgpt', left + 22, 403))
    path, x = text('@' + copy['rows'][1][2], left + 64, 429, 26, 400, LINK)
    out += [path, text(copy['ask'], x + 12, 429, 26, 400, INK)[0]]
    out.append(f'<circle cx="{left + 490}" cy="420" r="21" fill="{LINK}"/><path d="M{left + 490} 430v-19m-8 8l8-8 8 8" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>\n')
    Path(f'images/readme/hero-{lang}.svg').write_text(''.join(out), 'utf8', newline='\n')
