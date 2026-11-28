const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..', '..');

const echartsPackage = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'echarts', 'package.json'), 'utf8'));
const echartsVendor = fs.readFileSync(path.join(root, 'source', 'lib', 'echarts.min.js'));
const echartsDist = fs.readFileSync(path.join(root, 'node_modules', 'echarts', 'dist', 'echarts.min.js'));
const echarts = require('echarts');
assert.ok(echartsVendor.equals(echartsDist), `browser vendor must match the installed ECharts ${echartsPackage.version} dist`);
assert.match(echartsVendor.subarray(0, 1200).toString('utf8'), /Licensed to the Apache Software Foundation[\s\S]*Apache License, Version 2\.0/,
  'the vendored ECharts distribution must retain its Apache license header');
assert.equal(echarts.version, echartsPackage.version, 'runtime and installed ECharts versions must agree');
assert.equal(typeof echarts.init, 'function', 'calendar pages use echarts.init');
assert.equal(typeof echarts.getInstanceByDom, 'function', 'calendar pages check for existing chart instances');
assert.equal(typeof echarts.format?.formatTime, 'function', 'calendar tooltips use the retained formatTime API');

function sourceText(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function functionsBetween(source, startName, endName) {
  const start = source.indexOf(`    function ${startName}`);
  const end = source.indexOf(`    function ${endName}`, start);
  assert(start >= 0 && end > start, `${startName} or ${endName} is missing`);
  return source.slice(start, end);
}

class FixedDate extends Date {
  constructor(...args) {
    super(...(args.length ? args : [2026, 8, 12, 12]));
  }
}

class NewYearDate extends Date {
  constructor(...args) {
    super(...(args.length ? args : [2026, 0, 2, 12]));
  }
}

function buttonDocument(buttons) {
  return {
    createElement() {
      return {
        style: {},
        setAttribute(name, value) { this[name] = value; },
        addEventListener(name, handler) { this.handler = handler; }
      };
    }
  };
}

{
  const source = sourceText('source/calendar/index.md');
  const dateLogic = functionsBetween(source, 'parseDate', 'getRecords');
  const recentContext = vm.createContext({ Date: FixedDate });
  vm.runInContext(dateLogic, recentContext);
  const posts = Object.fromEntries(
    Array.from({ length: 7 }, (_, index) => [
      `2026-09-${String(index + 6).padStart(2, '0')}`,
      [{ title: 'fixture' }]
    ])
  );
  assert.deepStrictEqual(
    Array.from(recentContext.getRecentDates(posts)),
    ['2026-09-12', '2026-09-11', '2026-09-10', '2026-09-09', '2026-09-08', '2026-09-07', '2026-09-06'],
    'recent window must include seven calendar dates from midnight six days ago'
  );

  const crossYearContext = vm.createContext({ Date: NewYearDate });
  vm.runInContext(dateLogic, crossYearContext);
  const crossYearPosts = Object.fromEntries(
    Array.from({ length: 7 }, (_, index) => {
      const date = new Date(Date.UTC(2025, 11, 27 + index));
      return [date.toISOString().slice(0, 10), [{ title: 'fixture' }]];
    })
  );
  assert.deepStrictEqual(
    Array.from(crossYearContext.getRecentDates(crossYearPosts)),
    ['2026-01-02', '2026-01-01', '2025-12-31', '2025-12-30', '2025-12-29', '2025-12-28', '2025-12-27'],
    'recent window must cross the year boundary'
  );

  const buttons = [];
  const gridContext = vm.createContext({
    document: buttonDocument(buttons),
    gridControls: { innerHTML: '', appendChild(button) { buttons.push(button); } },
    renderUpdates() {}
  });
  vm.runInContext(functionsBetween(source, 'renderGridControls', 'showYear'), gridContext);
  gridContext.renderGridControls({}, '2024');
  assert.strictEqual(buttons.length, 366, 'leap years must expose all 366 date controls');
  assert.match(buttons[buttons.length - 1]['aria-label'], /^2024-12-31/);

  buttons.length = 0;
  gridContext.renderGridControls({}, '2023');
  assert.strictEqual(buttons.length, 365, 'non-leap years must expose 365 date controls');
  assert.match(buttons[buttons.length - 1]['aria-label'], /^2023-12-31/);
}

{
  const source = sourceText('source/calendar/index.md');
  const posts = {
    '2026-09-12': [{ title: 'recent' }],
    '2026-09-10': [{ title: 'recent two' }],
    '2026-09-02': [{ title: 'selected old date' }],
    '2025-12-31': [{ title: 'older year' }]
  };

  function renderFor({ year, latestYear = '2026', selectedDate = '' }) {
    const rendered = [];
    const context = vm.createContext({
      Date: FixedDate,
      selectedYear: year,
      selectedDate,
      latestYear,
      calendarElement: { innerHTML: '' },
      Calendar: { init() { return {}; } },
      renderGridControls() {},
      bindCalendarClick() {},
      statusElement: { textContent: '' },
      yearsElement: { querySelectorAll() { return []; } },
      getArticleCount() { return 4; },
      renderUpdates(_posts, dates, title) { rendered.push({ dates: Array.from(dates), title }); }
    });
    vm.runInContext(functionsBetween(source, 'parseDate', 'getRecords'), context);
    const showYearStart = source.indexOf('    function showYear');
    const showYearEnd = source.indexOf('    Promise.all([', showYearStart);
    assert(showYearStart >= 0 && showYearEnd > showYearStart, 'showYear block is missing');
    vm.runInContext(source.slice(showYearStart, showYearEnd), context);
    context.showYear({}, posts, year);
    return { context, rendered: rendered.at(-1) };
  }

  const selectedLatestYear = renderFor({ year: '2026', selectedDate: '2026-09-02' });
  assert.deepStrictEqual(selectedLatestYear.rendered.dates, ['2026-09-02'],
    'a selected date with posts in the latest year must take priority over the recent-week default');

  const defaultLatestYear = renderFor({ year: '2026' });
  assert.deepStrictEqual(defaultLatestYear.rendered.dates, ['2026-09-12', '2026-09-10'],
    'the latest year must keep the recent-week default when no date was selected');
  assert.strictEqual(defaultLatestYear.rendered.title, '近一週發表的文章');

  const selectedOlderYear = renderFor({ year: '2025', selectedDate: '2025-12-31' });
  assert.deepStrictEqual(selectedOlderYear.rendered.dates, ['2025-12-31'],
    'a selected date in an older year must remain selected');

  const crossYearDate = renderFor({ year: '2026', selectedDate: '2025-12-31' });
  assert.strictEqual(crossYearDate.context.selectedDate, '', 'a date outside the selected year must be cleared');
  assert.deepStrictEqual(crossYearDate.rendered.dates, ['2026-09-12', '2026-09-10'],
    'a cross-year date must fall back to the latest-year recent-week default');

  const dateWithoutPosts = renderFor({ year: '2026', selectedDate: '2026-09-03' });
  assert.deepStrictEqual(dateWithoutPosts.rendered.dates, ['2026-09-03'],
    'a valid selected date without posts must remain selected so its empty state can be restored');
  assert.strictEqual(dateWithoutPosts.rendered.title, '2026-09-03 發表內容');

  const invalidDate = renderFor({ year: '2026', selectedDate: '2026-09-31' });
  assert.deepStrictEqual(invalidDate.rendered.dates, ['2026-09-12', '2026-09-10'],
    'an impossible calendar date must fall back to the existing recent-week default');
  assert.strictEqual(invalidDate.context.isCalendarDate('2024-02-29'), true, 'leap days must be accepted');
  assert.strictEqual(invalidDate.context.isCalendarDate('2025-02-29'), false, 'impossible leap days must be rejected');
}

{
  const registered = {};
  const hexo = { extend: { generator: { register(name, generator) { registered[name] = generator; } } } };
  const generatorSource = sourceText('scripts/calendar-generator.js');
  vm.runInNewContext(generatorSource, {
    hexo,
    require(modulePath) {
      assert.strictEqual(modulePath, '../tools/lib/post-surface');
      return require('../../tools/lib/post-surface');
    }
  });
  const post = (title, path, surfaces) => ({
    title,
    path,
    source: `source/_posts/${path.replaceAll('/', '-')}.md`,
    surfaces,
    date: { format: () => '2026-09-20' },
    updated: { format: () => '2026-09-12' },
    categories: { toArray: () => [{ name: '學習' }] }
  });
  const profileOnly = post('A-only', 'a-only/', ['profile']);
  const memoryOnly = post('B-only', 'b-only/', ['memory']);
  const dual = post('雙面', 'dual/', ['memory', 'profile']);
  const locals = { posts: [profileOnly, memoryOnly, dual] };
  const calendar = JSON.parse(registered.calendar_json(locals).data);
  const details = JSON.parse(registered.calendar_posts_json(locals).data);
  assert.deepStrictEqual(calendar, { '2026-09-20': 2 }, 'B heatmap counts memory-only and dual posts, excluding profile-only posts');
  assert.deepStrictEqual(details['2026-09-20'].map(item => item.url), ['/b-only/', '/dual/']);
  assert.strictEqual(details['2026-09-20'][0].date, '2026-09-20');
  assert.strictEqual(details['2026-09-12'], undefined, 'updated must not move an event to today');
}

{
  const source = sourceText('source/lib/calendar.js');
  let option;
  const chart = { resize() {}, setOption(value) { option = value; } };
  const dom = { style: {} };
  const context = vm.createContext({
    document: { getElementById() { return dom; } },
    window: { innerWidth: 1000 },
    echarts: {
      init() { return chart; },
      getInstanceByDom() { return null; },
      format: { formatTime(format, date) { return date; } }
    }
  });
  vm.runInContext(source, context);

  const counts = {
    '2020-11-03': 2,
    '2020-12-17': 1,
    '2021-02-01': 1,
    '2022-02-01': 4,
    '2023-02-01': 2,
    '2024-02-01': 2,
    '2025-02-01': 2,
    '2026-02-01': 10,
    '2026-02-02': 1
  };
  const colorChart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 1000, height: 250 });
  try {
    let singlePostColor;
    for (let year = 2026; year >= 2020; year -= 1) {
      const yearCounts = { ...counts, [`${year}-06-01`]: 1 };
      context.Calendar.init('calendar', { data: yearCounts, year: String(year) });
      assert.strictEqual(option.visualMap.max, 10, 'year switching must retain the same scale as 2026');
      assert.ok(option.series[0].data.every(([date]) => date.startsWith(`${year}-`)),
        'the shared scale must not include other years in the visible calendar');
      colorChart.setOption(option, true);
      const index = option.series[0].data.findIndex(([date]) => date === `${year}-06-01`);
      const color = colorChart.getVisual({ seriesIndex: 0, dataIndex: index }, 'color');
      assert.ok(color, 'ECharts must assign a color to single-post days');
      if (singlePostColor === undefined) singlePostColor = color;
      assert.strictEqual(color, singlePostColor, 'one post must have the same color in every year');
    }
  } finally {
    colorChart.dispose();
  }

  context.Calendar.init('calendar', { data: {}, year: '2020' });
  assert.strictEqual(option.visualMap.max, 1, 'empty data must retain a valid scale');
  context.Calendar.init('calendar', { data: { '2021-02-01': 1 }, year: '2021' });
  assert.strictEqual(option.visualMap.max, 1, 'single-post data must retain a valid scale');

  context.Calendar.init('calendar', {
    data: { '2026-09-04': 5 },
    year: '2026',
    calendarTop: 55,
    maxValue: 4,
    colors: ['zero', 'one', 'two', 'three', 'four'],
    visualMap: {
      type: 'piecewise',
      pieces: [
        { value: 0, label: '0' },
        { value: 1, label: '1' },
        { value: 2, label: '2' },
        { value: 3, label: '3' },
        { min: 4, label: '4+' }
      ]
    },
    tooltipUnit: '個當日新增題目'
  });
  assert.strictEqual(option.visualMap.type, 'piecewise');
  assert.strictEqual(option.visualMap.max, 4, 'explicit scales must override the shared default');
  assert.strictEqual(option.calendar.top, 55);
  assert.deepStrictEqual(Array.from(option.visualMap.pieces).at(-1), { min: 4, label: '4+' });
  assert.strictEqual(option.tooltip.formatter({ data: ['2026-09-04', 5] }), '2026-09-04: 5 個當日新增題目');
}

console.log('calendar tests passed: date selection, seven-day window, leap-year controls, exact reading counts, and planned entries');
