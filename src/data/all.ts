// Registers every season synchronously: for the room server, scripts and tests, where bundle size doesn't matter.
// The browser uses loadSeason() from ./load instead, so each season downloads only when it's picked.

import { registerSeason, type SeasonFiles } from './load';
import s2008 from '../../data/seasons/2008/bundle';
import s2009 from '../../data/seasons/2009/bundle';
import s2010 from '../../data/seasons/2010/bundle';
import s2011 from '../../data/seasons/2011/bundle';
import s2012 from '../../data/seasons/2012/bundle';
import s2013 from '../../data/seasons/2013/bundle';
import s2014 from '../../data/seasons/2014/bundle';
import s2015 from '../../data/seasons/2015/bundle';
import s2016 from '../../data/seasons/2016/bundle';
import s2017 from '../../data/seasons/2017/bundle';
import s2018 from '../../data/seasons/2018/bundle';
import s2019 from '../../data/seasons/2019/bundle';
import s2020 from '../../data/seasons/2020/bundle';
import s2021 from '../../data/seasons/2021/bundle';
import s2022 from '../../data/seasons/2022/bundle';
import s2023 from '../../data/seasons/2023/bundle';
import s2024 from '../../data/seasons/2024/bundle';
import s2025 from '../../data/seasons/2025/bundle';
import s2026 from '../../data/seasons/2026/bundle';
import s2027 from '../../data/seasons/2027/bundle';

const all: SeasonFiles[] = [s2008, s2009, s2010, s2011, s2012, s2013, s2014, s2015, s2016, s2017, s2018, s2019, s2020, s2021, s2022, s2023, s2024, s2025, s2026, s2027];
for (const f of all) registerSeason(f);

export * from './load';
