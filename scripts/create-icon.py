from pathlib import Path
from PIL import Image, ImageDraw
root=Path('resources');root.mkdir(exist_ok=True)
image=Image.new('RGBA',(256,256),(0,0,0,0))
draw=ImageDraw.Draw(image)
draw.rounded_rectangle((4,4,252,252),radius=57,fill='#6656df')
# Folded workspace cards form a W, matching the broader Workfolio identity.
draw.line([(53,77),(86,179),(128,111),(170,179),(203,77)],fill='#ffffff',width=22,joint='curve')
for x,y in [(53,77),(86,179),(128,111),(170,179),(203,77)]:
    draw.ellipse((x-11,y-11,x+11,y+11),fill='#ffffff')
image.save(root/'icon.png')
image.save(root/'icon.ico',sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
