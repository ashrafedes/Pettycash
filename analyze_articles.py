import re, os, itertools, csv
from html.parser import HTMLParser

class TextExtract(HTMLParser):
    def __init__(self):
        super().__init__(); self.skip=0; self.parts=[]; self.in_content=False
    def handle_starttag(self,tag,attrs):
        d=dict(attrs)
        if tag in('script','style','nav','header','footer'): self.skip+=1
        if d.get('id')=='article-content': self.in_content=True
    def handle_endtag(self,tag):
        if tag in('script','style','nav','header','footer') and self.skip>0: self.skip-=1
    def handle_data(self,d):
        if self.skip==0 and self.in_content and d.strip(): self.parts.append(d.strip())

def shingles(words,n=4):
    return set(tuple(words[i:i+n]) for i in range(len(words)-n+1))

files=sorted(os.listdir('en/articles'))
docs={}
for f in files:
    p=TextExtract(); 
    try: p.feed(open('en/articles/'+f,encoding='utf-8').read())
    except Exception as e: print('ERR',f,e); continue
    txt=' '.join(p.parts).lower()
    words=re.findall(r'[a-z]+',txt)
    docs[f]={'words':words,'shingles':shingles(words),'wc':len(words)}

items=list(docs.items())
print(f"{len(items)} articles")
# pairwise similarity
sim={}
for (f1,d1),(f2,d2) in itertools.combinations(items,2):
    if not d1['shingles'] or not d2['shingles']: continue
    inter=len(d1['shingles']&d2['shingles'])
    if inter==0: continue
    j=inter/len(d1['shingles']|d2['shingles'])
    if j>0.25:
        sim.setdefault(f1,[]).append((f2,round(j,2)))
        sim.setdefault(f2,[]).append((f1,round(j,2)))

with open('reports/article_similarity.csv','w',newline='',encoding='utf-8') as fh:
    w=csv.writer(fh); w.writerow(['file','word_count','max_similarity','most_similar','similar_count'])
    for f,d in items:
        s=sorted(sim.get(f,[]),key=lambda x:-x[1])
        w.writerow([f,d['wc'],s[0][1] if s else 0,s[0][0] if s else '',len(s)])

hi=sum(1 for f in sim if max(x[1] for x in sim[f])>0.6)
med=sum(1 for f in sim if 0.4<max(x[1] for x in sim[f])<=0.6)
print(f">0.6 similar: {hi}, 0.4-0.6: {med}, <=0.4/isolated: {len(items)-hi-med}")
wcs=sorted(d['wc'] for d in docs.values()); print('wc min/median/max',wcs[0],wcs[len(wcs)//2],wcs[-1])
