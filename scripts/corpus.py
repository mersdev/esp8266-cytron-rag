"""Package the baseline extraction and Cytron source pages for the Worker bundle."""
import csv, json, sqlite3, sys
from pathlib import Path
import pymupdf

db = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
db.row_factory = sqlite3.Row
chunks = [dict(row, board="maker-esp32", id=f"m{row['id']}", pdf="maker-esp32/"+row['pdf'])
          for row in db.execute("SELECT c.id,pdf,page,total,title,url,c.text AS body FROM chunks c JOIN documents d ON c.document=d.id ORDER BY c.id")]
for filename in ("Robo-Pico", "CircuitPython"):
    path = f"robo-pico/{filename}.pdf"
    doc = pymupdf.open("data/"+path)
    for page in doc:
        text = page.get_text().strip()
        title, url = "Robo Pico datasheet", "https://www.cytron.io/p-robo-pico"
        if filename == "CircuitPython":
            title, url, text = text.split("\n", 2)
            title = "Robo Pico CircuitPython · "+title
        for i in range(0,len(text),1600):
            chunks.append(dict(board="robo-pico", id=f"{filename}-{page.number+1}-{i}", pdf=path,
                               page=page.number+1,total=len(doc),title=title,url=url,body=text[i:i+1850]))
Path(".build/corpus.json").write_text(json.dumps(chunks))
