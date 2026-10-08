export function isAtCaptionBottom(box:Pick<HTMLElement,'scrollHeight'|'clientHeight'|'scrollTop'>){
 return box.scrollHeight-box.clientHeight-box.scrollTop<=32;
}
