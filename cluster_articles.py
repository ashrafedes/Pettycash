import re, os, itertools, csv, json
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
    p=TextExtract(); p.feed(open('en/articles/'+f,encoding='utf-8').read())
    words=re.findall(r'[a-z]+',' '.join(p.parts).lower())
    docs[f]={'shingles':shingles(words),'wc':len(words)}

items=list(docs)
adj={f:set() for f in items}
for f1,f2 in itertools.combinations(items,2):
    s1,s2=docs[f1]['shingles'],docs[f2]['shingles']
    if not s1 or not s2: continue
    j=len(s1&s2)/len(s1|s2)
    if j>0.5:
        adj[f1].add(f2); adj[f2].add(f1)

seen=set(); clusters=[]
for f in items:
    if f in seen: continue
    stack=[f]; comp=[]
    while stack:
        x=stack.pop()
        if x in seen: continue
        seen.add(x); comp.append(x); stack.extend(adj[x])
    clusters.append(comp)

# keep = longest in each cluster, tie-break by filename
keep=[]; prune=[]
for c in clusters:
    c=sorted(c,key=lambda f:(-docs[f]['wc'],f))
    keep.append(c[0]); prune.extend(c[1:])

keep_sorted=sorted(keep)
# redirect target for pruned: the kept member of its cluster
redirect={}
for c in clusters:
    c=sorted(c,key=lambda f:(-docs[f]['wc'],f))
    for f in c[1:]: redirect[f]=c[0]

json.dump({'keep':keep_sorted,'prune':sorted(prune),'redirect_to':redirect,'wordcounts':{f:docs[f]['wc'] for f in items}},open('reports/article_clusters.json','w'),indent=1)
print(f"clusters={len(clusters)} keep={len(keep)} prune={len(prune)}")
for c in sorted(clusters,key=lambda c:-len(c))[:15]:
    c2=sorted(c,key=lambda f:(-docs[f]['wc'],f))
    print(len(c),'KEEP',c2[0],'| prune:',', '.join(x.replace('.html','') for x in c2[1:6]))
