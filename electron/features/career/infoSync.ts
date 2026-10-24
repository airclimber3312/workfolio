import type ExcelJS from 'exceljs';
const key=(value:unknown)=>{const normalized=String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');return normalized==='ssn'?'ssnlast4':normalized;};
/** Keep workbook-specific fields and row positions while updating mapped values. */
export function mergeInfoSheet(sheet:ExcelJS.Worksheet,remote:unknown[][]){
 const generated=new Map<string,unknown[]>();
 for(let row=2;row<=sheet.rowCount;row++){
   const cells=[sheet.getCell(row,1).value,sheet.getCell(row,2).value];
   if(key(cells[0]))generated.set(key(cells[0]),cells);
 }
 const rows=remote.length?remote.map(row=>[row[0]??'',row[1]??'']):[['','']];
 for(let row=0;row<rows.length;row++){
   const mapped=generated.get(key(rows[row][0]));
   if(mapped){rows[row]=[mapped[0] as any,mapped[1] as any];generated.delete(key(mapped[0]));}
 }
 rows.push(...[...generated.values()].map(row=>[row[0] as any,row[1] as any]));
 for(let row=1;row<=Math.max(rows.length,sheet.rowCount);row++){
   sheet.getCell(row,1).value=rows[row-1]?.[0] as any||null;
   sheet.getCell(row,2).value=rows[row-1]?.[1] as any||null;
 }
}
