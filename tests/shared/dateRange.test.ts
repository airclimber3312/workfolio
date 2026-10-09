import {it,expect} from 'vitest';
import {matchesDateRange} from '../../shared/dateRange';
it('filters inclusive local calendar dates through the end of the day',()=>{
 const early=new Date(2026,9,9,0,0).getTime(),late=new Date(2026,9,9,23,59,59).getTime();
 expect(matchesDateRange(early,'2026-10-09','2026-10-09')).toBe(true);expect(matchesDateRange(late,'2026-10-09','2026-10-09')).toBe(true);
 expect(matchesDateRange(new Date(2026,9,10).getTime(),'','2026-10-09')).toBe(false);expect(matchesDateRange(new Date(2026,9,8).getTime(),'2026-10-09','')).toBe(false);
 expect(matchesDateRange(late)).toBe(true);expect(matchesDateRange(late,'2026-10-10','2026-10-08')).toBe(false);
});
