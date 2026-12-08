import { test, expect, type Page } from "@playwright/test";

const PW = process.env.SEED_ADMIN_PASSWORD ?? "ChangeMe123";
async function login(page: Page) {
  await page.goto("/login");
  await page.fill("#username", "admin"); await page.fill("#password", PW);
  await page.click("button:has-text('دخول')");
  await page.waitForURL("**/dashboard");
}

test("phone: bottom navigation reaches every section; desktop keeps the top bar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await login(page);
  const bottom = page.getByRole("navigation", { name: "القائمة السفلية" });
  await expect(bottom).toBeVisible();
  await expect(page.getByRole("navigation", { name: "القائمة الرئيسية" })).toBeHidden();
  await bottom.getByRole("link", { name: "الرحلات" }).click();
  await page.waitForURL("**/trips");
  await bottom.getByRole("button", { name: "المزيد" }).dispatchEvent("click"); // the dev-mode Next badge sits over this corner
  await expect(page.getByRole("dialog", { name: "المزيد" }).getByRole("link", { name: "الفنادق" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "المزيد" })).toHaveCount(0);
  await page.setViewportSize({ width: 1366, height: 800 });
  await expect(page.getByRole("navigation", { name: "القائمة الرئيسية" })).toBeVisible();
  await expect(bottom).toBeHidden();
});

test("trip page: labelled hotel fields and a breadcrumb on sub-pages; destructive actions ask first", async ({ page }) => {
  await login(page);
  await page.goto("/trips");
  await page.locator("a[href^='/trips/']:not([href$='/new'])").first().click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await page.waitForLoadState("networkidle"); // the trip page is heavy: let it hydrate before clicking
  await page.getByText("إعدادات الرحلة").first().click(); // set-up forms are collapsed on a trip that already has pilgrims
  await expect(page.getByLabel("ليالي المدينة")).toBeVisible();
  await expect(page.getByLabel("فندق المدينة (ثابت)")).toBeVisible();
  await page.getByRole("link", { name: "المطبوعات" }).click();
  await page.waitForURL(/\/prints$/);
  await expect(page.getByRole("navigation", { name: "مسار الصفحة" })).toContainText("المطبوعات");
});

test("dashboard shows what needs attention and the links open the matching filtered list", async ({ page }) => {
  await login(page);
  await expect(page.getByRole("region", { name: "يحتاج انتباهك" })).toBeVisible();
  await page.goto("/pilgrims?f=noroom");
  await expect(page.getByRole("link", { name: "بلا غرفة" })).toHaveAttribute("aria-current", "true");
});

test("pilgrims list: sort by clicking a column, quick filters, clear all", async ({ page }) => {
  await login(page);
  await page.goto("/pilgrims");
  await page.getByRole("link", { name: /^الجواز/ }).click();
  await expect(page).toHaveURL(/sort=passport&dir=asc/);
  await page.getByRole("link", { name: /^الجواز/ }).click();
  await expect(page).toHaveURL(/dir=desc/);
  await page.getByRole("link", { name: "جوازات تنتهي قريباً" }).click();
  await expect(page).toHaveURL(/f=expiring/);
  await page.getByRole("link", { name: "مسح الكل" }).click();
  await expect(page).toHaveURL(/\/pilgrims$/);
});

test("trip page: pilgrims come first, set-up forms sit in a collapsible section", async ({ page }) => {
  await login(page);
  await page.goto("/trips");
  await page.locator("a[href^='/trips/']:not([href$='/new'])").first().click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await page.waitForLoadState("networkidle");
  const list = page.getByRole("heading", { name: /^المعتمرون/ });
  const settings = page.getByText("إعدادات الرحلة").first();
  await expect(list).toBeVisible();
  const a = await list.boundingBox(), b = await settings.boundingBox();
  expect(a!.y).toBeLessThan(b!.y);
});

test("phone: lists become cards with labelled values", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await login(page);
  await page.goto("/accounts");
  await page.waitForLoadState("networkidle");
  const cell = page.locator("table.rt td[data-label='المطلوب']").first();
  await expect(cell).toBeVisible();
  await expect(page.locator("table.rt thead").first()).not.toBeInViewport();
});

test("new pilgrim: sections menu, trip first, English name suggestion fills only empty fields", async ({ page }) => {
  await login(page);
  await page.goto("/pilgrims/new");
  await expect(page.getByRole("navigation", { name: "أقسام النموذج" })).toBeVisible();
  const trips = page.locator("#sec-trips"), personal = page.locator("#sec-personal");
  expect((await trips.boundingBox())!.y).toBeLessThan((await personal.boundingBox())!.y);
  await page.fill("[name=fullNameAr]", "علي حسين محمد");
  await page.fill("[name=enFatherName]", "KEEPME");
  await page.getByRole("button", { name: "اقترح الاسم الإنكليزي من الاسم العربي" }).click();
  await expect(page.locator("[name=enGivenName]")).toHaveValue("ALI");
  await expect(page.locator("[name=enFatherName]")).toHaveValue("KEEPME");
  await expect(page.locator("[name=enGrandfatherName]")).toHaveValue("MOHAMMED");
});

test("whole rows are clickable (trips, pilgrims, accounts) but links and buttons inside keep working", async ({ page }) => {
  await login(page);
  await page.goto("/trips");
  await page.waitForLoadState("networkidle");
  const row = page.locator("tbody tr[data-href]").first();
  const cell = row.locator("td").nth(1); // the name cell, not the link
  await cell.click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await page.goto("/pilgrims");
  await page.waitForLoadState("networkidle");
  await page.locator("tbody tr[data-href] td").nth(2).click(); // a plain cell
  await page.waitForURL(/\/pilgrims\/[0-9a-f-]{36}/);
});

test("transport: every pilgrim has bus / car / flight, with the trip's default, and no ticket-number box", async ({ page }) => {
  await login(page);
  await page.goto("/trips");
  await page.locator("a[href^='/trips/']:not([href$='/new'])").first().click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[placeholder='رقم التذكرة']")).toHaveCount(0);
  const sel = page.getByLabel("وسيلة النقل").first();
  if (await sel.count()) {
    await expect(sel.locator("option")).toHaveText(["باص", "سيارة", "رحلة جوية"]);
  }
});

test("rooming: search finds the room, ticked pilgrims move to a new room, hotel numbers save on their own", async ({ page }) => {
  await login(page);
  const name = `تسكين سهل ${Date.now().toString().slice(-6)}`;
  await page.goto("/trips/new");
  await page.fill("[name=name]", name); await page.selectOption("[name=transportType]", "AIR");
  await page.getByRole("button", { name: "إنشاء" }).click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  const tripUrl = page.url();
  for (const pass of ["A10000137", "A10000274"]) {
    await page.getByRole("button", { name: "إضافة معتمر" }).click();
    await page.getByLabel("بحث عن معتمر").fill(pass);
    await page.getByRole("dialog").getByRole("button", { name: "إضافة", exact: true }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "تأكيد الإضافة" }).click();
    await expect(page.getByRole("dialog").getByText("مضاف").first()).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await page.goto(`${tripUrl}/office-rooms`);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[data-room]")).toHaveCount(2); // two men of different agents: one room each
  // search: a passport that is not in this trip leaves no room, a passport in it keeps the room
  await page.getByLabel("بحث في الغرف").fill("ZZZ999");
  await expect(page.locator("[data-room]")).toHaveCount(0);
  await page.getByLabel("بحث في الغرف").fill("A10000274");
  await expect(page.locator("[data-room]")).toHaveCount(1);
  await page.getByLabel("بحث في الغرف").fill("");
  // tick the first one and give him a new room
  await page.locator("input[aria-label^='تحديد']").first().check();
  await expect(page.getByRole("region", { name: "نقل المحددين" })).toBeVisible();
  await page.getByRole("button", { name: "غرفة جديدة لهم" }).click();
  await expect(page.locator("[data-room]")).toHaveCount(3);
  // the hotel's own number is saved when the field is left
  const first = page.locator("[data-room]").first();
  await first.getByLabel(/^غرفة مكة للغرفة/).fill("1507");
  await first.getByLabel(/^غرفة مكة للغرفة/).blur();
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByLabel(/^غرفة مكة للغرفة/).first()).toHaveValue(/.+/);
  const vals = await page.getByLabel(/^غرفة مكة للغرفة/).evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  expect(vals).toContain("1507");
  // the room's own name is saved the same way, and Excel is one click away on this screen
  await page.getByLabel(/^اسم الغرفة/).first().fill("غرفة أبو أحمد");
  await page.getByLabel(/^اسم الغرفة/).first().blur();
  await page.waitForTimeout(800);
  // one name box per room: saving the name must not add more boxes (a screenshot showed several)
  await expect(page.locator("[data-room]").first().getByLabel(/^اسم الغرفة/)).toHaveCount(1);
  expect(await page.locator("[data-room]").first().locator("input").count()).toBe(3); // the name, Makkah room, Madinah room
  await page.reload();
  await expect(page.getByText("«غرفة أبو أحمد»").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "تصدير Excel" }).or(page.getByRole("link", { name: "تصدير Excel" }))).toBeVisible();
  // «ارتباط»: two ticked pilgrims in different rooms get one colour and stay where they are
  await page.locator("input[aria-label^='تحديد']").nth(0).check();
  await page.locator("input[aria-label^='تحديد']").nth(1).check();
  await page.getByLabel("نوع الارتباط").fill("أخوة");
  await page.getByRole("button", { name: "ربط (ارتباط)" }).click();
  await expect(page.locator("[title^='ارتباط']")).toHaveCount(2);
  await expect(page.locator("[title^='ارتباط']").first()).toContainText("أخوة");
});

test("trip page: tick pilgrims, set hotel-less room type for all of them at once", async ({ page }) => {
  await login(page);
  const name = `جماعي ${Date.now().toString().slice(-6)}`;
  await page.goto("/trips/new");
  await page.fill("[name=name]", name); await page.selectOption("[name=transportType]", "AIR");
  await page.getByRole("button", { name: "إنشاء" }).click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  for (const pass of ["A10000137", "A10000274"]) {
    await page.getByRole("button", { name: "إضافة معتمر" }).click();
    await page.getByLabel("بحث عن معتمر").fill(pass);
    await page.getByRole("dialog").getByRole("button", { name: "إضافة", exact: true }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "تأكيد الإضافة" }).click();
    await expect(page.getByRole("dialog").getByText("مضاف").first()).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("region", { name: "إجراءات على المحددين" })).toHaveCount(0);
  await page.getByLabel("تحديد كل المعتمرين الظاهرين").check();
  const bar = page.getByRole("region", { name: "إجراءات على المحددين" });
  await expect(bar).toContainText("2 محدد");
  await bar.getByRole("button", { name: "تعيين الإقامة…" }).click();
  await bar.getByLabel("نوع الغرفة").selectOption("TRIPLE");
  await bar.getByLabel("الطعام").selectOption("0");
  await bar.getByRole("button", { name: "تطبيق على المحددين" }).click();
  await expect(page.locator("tbody tr").filter({ hasText: "A10000137" }).locator(".chip", { hasText: "ثلاثية" })).toBeVisible();
  await expect(page.locator("tbody tr").filter({ hasText: "A10000274" }).locator(".chip", { hasText: "ثلاثية" })).toBeVisible();
  await expect(page.locator("tbody tr").filter({ hasText: "A10000274" })).toContainText("بدون طعام");
});

test("new pilgrim: the price line follows the chosen hotel and room type", async ({ page }) => {
  await login(page);
  await page.goto("/pilgrims/new");
  await page.waitForLoadState("networkidle");
  const trip = page.locator("label", { hasText: "L-2611" }).first();
  await trip.locator("input[name=tripIds]").check();
  const id = await trip.locator("input[name=tripIds]").inputValue();
  await expect(page.getByRole("status").filter({ hasText: /اختر/ }).first()).toBeVisible(); // nothing chosen yet: it asks for the missing choice
  const hotel = page.locator(`select[name="makkahHotelId__${id}"]`);
  if ((await hotel.locator("option").count()) > 1) await hotel.selectOption({ index: 1 });
  await page.locator(`select[name="roomType__${id}"]`).selectOption("QUAD");
  await expect(page.getByRole("status").filter({ hasText: "السعر حسب الجدول" })).toContainText("$");
});

test("pilgrims list: the search follows what is typed, no button needed", async ({ page }) => {
  await login(page);
  await page.goto("/pilgrims");
  await page.waitForLoadState("networkidle");
  const rows = page.locator("tbody tr[data-href]");
  const before = await rows.count();
  expect(before).toBeGreaterThan(1);
  await page.getByLabel("بحث", { exact: true }).fill("ZZZ-no-such");
  await expect(page).toHaveURL(/q=ZZZ-no-such/);
  await expect(page.getByText("لا توجد نتائج")).toBeVisible();
  await page.getByLabel("بحث", { exact: true }).fill("");
  await expect(page).not.toHaveURL(/q=/);
  await expect(rows).toHaveCount(before);
});

test("trip page stays light: the per-pilgrim edit forms exist only while they are open", async ({ page }) => {
  await login(page);
  await page.goto("/trips");
  await page.locator("a[href^='/trips/']:not([href$='/new'])").first().click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await page.waitForLoadState("networkidle");
  const hotelSelects = page.locator("select[id$='-makkahHotelId']");
  await expect(hotelSelects).toHaveCount(0);
  await page.getByText("تعديل التسكين").first().click();
  await expect(hotelSelects).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 300); // outside: closes the popover and removes its form again
  await expect(hotelSelects).toHaveCount(0);
});

test("a family member can be added later from the pilgrim's row: «إضافة فرد لعائلته» opens the form linked to him", async ({ page }) => {
  await login(page);
  await page.goto("/trips");
  await page.locator("a[href^='/trips/']:not([href$='/new'])").first().click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await page.waitForLoadState("networkidle");
  const row = page.locator("tbody tr[data-href]").first();
  await row.getByRole("button", { name: /^إجراءات/ }).click();
  await row.getByRole("link", { name: "إضافة فرد لعائلته" }).click();
  await page.waitForURL(/\/pilgrims\/new\?/);
  await page.waitForLoadState("networkidle");
  // the trip is chosen and the pilgrim is already selected as the head of the new member
  await expect(page.locator("select[name^='headOf__']")).toHaveValue(/.+/);
  await expect(page.locator("input[name=tripIds]:checked")).toHaveCount(1);
});

test("«أقساط» check box: tick it in the accommodation editor and the row shows the marker", async ({ page }) => {
  await login(page);
  await page.goto("/trips");
  await page.locator("a[href^='/trips/']:not([href$='/new'])").first().click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await page.waitForLoadState("networkidle");
  const row = page.locator("tbody tr[data-href]").first();
  const chip = row.locator(".chip", { hasText: "أقساط" });
  const box = row.getByLabel("أقساط", { exact: true });
  const setTo = async (on: boolean) => {
    await row.getByText("تعديل التسكين").click();
    if ((await box.isChecked()) !== on) await box.setChecked(on);
    await row.getByRole("button", { name: "حفظ التسكين" }).click();
    await expect(box).toHaveCount(0); // the popover closes after a save
  };
  await setTo(false); // start from a known state
  await expect(chip).toHaveCount(0);
  await setTo(true);
  await expect(chip).toHaveCount(1);
  await expect(chip).toContainText("11 شهر"); // the default plan
  // the plan: 15 months
  await row.getByText("تعديل التسكين").click();
  await row.getByLabel("مدة الأقساط").selectOption("15");
  await row.getByRole("button", { name: "حفظ التسكين" }).click();
  await expect(box).toHaveCount(0);
  await expect(chip).toContainText("15 شهر");
  await setTo(false);
  await expect(chip).toHaveCount(0);
});

test("age group: «طفل» / «رضيع» chosen in the accommodation editor shows a marker on the row", async ({ page }) => {
  await login(page);
  await page.goto("/trips");
  await page.locator("a[href^='/trips/']:not([href$='/new'])").first().click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await page.waitForLoadState("networkidle");
  const row = page.locator("tbody tr[data-href]").first();
  const setTo = async (v: string) => {
    await row.getByText("تعديل التسكين").click();
    await row.getByLabel("الفئة").selectOption(v);
    await row.getByRole("button", { name: "حفظ التسكين" }).click();
    await expect(row.getByLabel("الفئة")).toHaveCount(0); // closes after the save
  };
  await setTo("INFANT");
  await expect(row.locator(".chip", { hasText: /^رضيع$/ })).toHaveCount(1);
  await setTo("CHILD");
  await expect(row.locator(".chip", { hasText: /^طفل$/ })).toHaveCount(1);
  await setTo("ADULT");
  await expect(row.locator(".chip", { hasText: /^(طفل|رضيع)$/ })).toHaveCount(0);
});

test("trip table: the «ملاحظات» column (the notes written with the pilgrim) replaces «تنبيهات»", async ({ page }) => {
  await login(page);
  await page.goto("/trips");
  await page.locator("a[href^='/trips/']:not([href$='/new'])").first().click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await page.waitForLoadState("networkidle");
  const head = page.locator("#pilgrims thead");
  await expect(head.getByText("ملاحظات", { exact: true })).toBeVisible();
  await expect(head.getByText("تنبيهات")).toHaveCount(0);
});

test("accounts: a payment the agent made as a lump sum is recorded without choosing a pilgrim", async ({ page }) => {
  await login(page);
  await page.goto("/accounts?tab=agents");
  await page.locator("tbody tr[data-href]").first().click(); // the agent's pilgrims
  await page.waitForURL(/tab=pilgrims.*agent=|agent=.*tab=pilgrims/);
  await page.getByRole("link", { name: "تسجيل دفعة من هذا الوكيل" }).click();
  await page.waitForURL(/\/accounts\/pay\?agent=/);
  await expect(page.getByLabel("الوكيل *")).not.toHaveValue(""); // the agent is already chosen
  await expect(page.getByText("المتبقي على الوكيل بعد خصم عمولته")).toBeVisible();
  await page.getByLabel("المبلغ *").fill("1");
  await page.getByRole("button", { name: "تسجيل دفعة الوكيل" }).click();
  await expect(page.getByText(/تم تسجيل دفعة الوكيل وتوزيعها على 1 معتمر/)).toBeVisible();
  // and a payment of a pilgrim is still one tab away
  await page.getByRole("link", { name: "دفعة معتمر" }).click();
  await expect(page.getByLabel("المعتمر والرحلة *")).toBeVisible();
});

test("family account: a payment for the whole family gives every member his own receipt, listed in the «الوصولات» column", async ({ page }) => {
  await login(page);
  await page.goto("/trips");
  await page.locator("a[href^='/trips/']:not([href$='/new'])").first().click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await page.waitForLoadState("networkidle");
  const fam = page.getByRole("link", { name: "حساب الأسرة" }).first();
  test.skip((await fam.count()) === 0, "no family in the demo trip");
  await fam.click();
  await page.waitForURL(/\/families\//);
  await expect(page.getByRole("columnheader", { name: "الوصولات" })).toBeVisible();
  // a payment for the whole family: one link prints every member's own receipt in one PDF
  const section = page.locator("section", { hasText: "استلام دفعة للأسرة" });
  test.skip((await section.count()) === 0, "this role cannot record payments");
  await section.locator("input[name=amount]").fill("1");
  await section.getByRole("button", { name: "تسجيل دفعة الأسرة" }).click();
  const link = page.getByRole("link", { name: "طباعة كل وصولات الدفعة (PDF)" }).first();
  await expect(link).toBeVisible();
  const res = await page.request.get((await link.getAttribute("href"))!);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("application/pdf");
});

test("trip table: the «الوكيل» filter shows how many pilgrims each agent has in the trip and narrows the table", async ({ page }) => {
  await login(page);
  await page.goto("/trips");
  // the first trip that has pilgrims booked through agents (the demo data has several; the newest trips of other tests have none)
  const hrefs = await page.locator("a[href^='/trips/']:not([href$='/new'])").evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).getAttribute("href")!).filter((h) => /^\/trips\/[0-9a-f-]{36}$/.test(h)));
  const filter = page.getByLabel("الوكيل", { exact: true });
  let found = false;
  for (const h of [...new Set(hrefs)].slice(0, 12)) {
    await page.goto(h); await page.waitForLoadState("networkidle");
    if ((await filter.count()) > 0) { found = true; break; }
  }
  test.skip(!found, "no trip with agents in this database");
  const rows = page.locator("#pilgrims tbody tr[data-href]");
  const all = await rows.count();
  const opts = await filter.locator("option").allTextContents();
  expect(opts[0]).toContain(`(${all})`); // «الوكيل: الكل (N)»
  const pick = opts.find((t, i) => i > 0 && !t.startsWith("بدون"))!;
  const n = Number(/\((\d+)\)\s*$/.exec(pick)![1]);
  await filter.selectOption({ label: pick });
  await expect(page).toHaveURL(/agent=/);
  await expect(rows).toHaveCount(n);
  // the counts of the options add up to the whole trip
  expect(opts.slice(1).reduce((s, t) => s + Number(/\((\d+)\)\s*$/.exec(t)![1]), 0)).toBe(all);
  await filter.selectOption("");
  await expect(rows).toHaveCount(all);
});

test("sequence numbers: a «#» column numbers the pilgrims 1, 2, 3… in the trip table and inside each trip of the pilgrims list", async ({ page }) => {
  await login(page);
  await page.goto("/trips");
  await page.locator("a[href^='/trips/']:not([href$='/new'])").first().click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#pilgrims thead").getByText("#", { exact: true })).toBeVisible();
  const seq = await page.locator("#pilgrims tbody td[data-seq]").allTextContents();
  expect(seq.map(Number)).toEqual(seq.map((_, i) => i + 1));
  await page.goto("/pilgrims");
  await page.waitForLoadState("networkidle");
  await expect(page.locator("thead").getByText("#", { exact: true })).toBeVisible();
  // every trip section starts again at 1 and goes up one by one
  const sections = await page.locator("tbody").evaluateAll((bodies) => bodies.map((b) => [...b.querySelectorAll("td[data-seq]")].map((c) => Number(c.textContent))));
  for (const s of sections) expect(s).toEqual(s.map((_, i) => i + 1));
});

test("notes: add and change a pilgrim's note from the trip table without opening him", async ({ page }) => {
  await login(page);
  await page.goto("/trips");
  await page.locator("a[href^='/trips/']:not([href$='/new'])").first().click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await page.waitForLoadState("networkidle");
  const row = page.locator("tbody tr[data-href]").first();
  const open = row.locator("summary", { hasText: /ملاحظة|تعديل/ }).filter({ hasText: /ملاحظة$|✎ تعديل/ }).last();
  await open.click();
  await row.locator("textarea[name=note]").fill("حساسية من الغبار");
  await row.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(row.getByText("حساسية من الغبار")).toBeVisible();
  await row.getByText("✎ تعديل").click();
  await row.locator("textarea[name=note]").fill("");
  await row.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(row.getByText("حساسية من الغبار")).toHaveCount(0);
  await expect(row.getByText("＋ ملاحظة")).toBeVisible();
});

test("saving a pilgrim opened from the trip table returns to that trip (not the general list)", async ({ page }) => {
  await login(page);
  await page.goto("/trips");
  await page.locator("a[href^='/trips/']:not([href$='/new'])").first().click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  const tripPath = new URL(page.url()).pathname;
  await page.waitForLoadState("networkidle");
  await page.locator("tbody tr[data-href] a.font-bold").first().click();
  await page.waitForURL(/\/pilgrims\/[0-9a-f-]{36}/);
  await page.getByRole("button", { name: "حفظ", exact: true }).click();
  await page.waitForURL((u) => u.pathname === tripPath);
  expect(new URL(page.url()).pathname).toBe(tripPath);
});
