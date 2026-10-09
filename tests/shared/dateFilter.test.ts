import {it,expect} from 'vitest';
import {matchesDate} from '../../shared/dateFilter';
it('matches only the selected local calendar date, including its last minute',()=>{
 const early=new Date(2026,9,9,0,0).getTime(),late=new Date(2026,9,9,23,59,59).getTime();
 expect(matchesDate(early,'2026-10-09')).toBe(true);expect(matchesDate(late,'2026-10-09')).toBe(true);
 expect(matchesDate(new Date(2026,9,10).getTime(),'2026-10-09')).toBe(false);expect(matchesDate(new Date(2026,9,8).getTime(),'2026-10-09')).toBe(false);
 expect(matchesDate(late)).toBe(true);
});
