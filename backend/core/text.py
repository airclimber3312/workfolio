"""Readable caption text shared by streaming and phrase engines."""
import re

def readable_text(text):
    if not text.isupper():return text
    text=text.lower()
    text=re.sub(r'(^|[.!?]\s+)([a-z])',lambda m:m[1]+m[2].upper(),text)
    return re.sub(r'\bi\b','I',text)
