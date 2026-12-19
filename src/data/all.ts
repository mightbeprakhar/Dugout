// Registers every season synchronously: for the room server, scripts and tests, where bundle size doesn't matter.
// The browser uses loadSeason() from ./load instead, so each season downloads only when it's picked.

import { registerSeason, type SeasonFiles } from './load';
import s2014 from '../../data/seasons/2014/bundle';
import s2018 from '../../data/seasons/2018/bundle';
import s2022 from '../../data/seasons/2022/bundle';
import s2023 from '../../data/seasons/2023/bundle';
import s2024 from '../../data/seasons/2024/bundle';
import s2025 from '../../data/seasons/2025/bundle';
import s2027 from '../../data/seasons/2027/bundle';

const all: SeasonFiles[] = [s2014, s2018, s2022, s2023, s2024, s2025, s2027];
for (const f of all) registerSeason(f);

export * from './load';
