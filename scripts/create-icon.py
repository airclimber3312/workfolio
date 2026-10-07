from pathlib import Path
from PIL import Image, ImageDraw
root=Path('resources');root.mkdir(exist_ok=True)
image=Image.new('RGBA',(256,256),(0,0,0,0))
draw=ImageDraw.Draw(image)
draw.rounded_rectangle((4,4,252,252),radius=57,fill='#a3d9b4')
for x,height in [(64,60),(96,106),(128,145),(160,88),(192,42)]:
    draw.rounded_rectangle((x-8,128-height/2,x+8,128+height/2),radius=8,fill='#15251b')
image.save(root/'icon.png')
image.save(root/'icon.ico',sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
