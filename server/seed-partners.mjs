export function getBishkekTimeContext(now = new Date()) {
  const bishkekMs = now.getTime() + 6 * 60 * 60 * 1000;
  const d = new Date(bishkekMs);
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const timeStr = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

  let period = "day";
  let politeGreeting = "Добрый день";
  if (hour >= 6 && hour < 12) {
    period = "morning";
    politeGreeting = "Доброе утро";
  } else if (hour >= 12 && hour < 18) {
    period = "day";
    politeGreeting = "Добрый день";
  } else if (hour >= 18 && hour < 22) {
    period = "evening";
    politeGreeting = "Добрый вечер";
  } else {
    period = "night";
    politeGreeting = "Здравствуйте, извините что пишу так поздно";
  }

  const isNight = hour >= 22 || hour < 7;
  const isColdOutreachAllowed = hour >= 9 && (hour < 21 || (hour === 21 && minute < 30));

  return {
    hour,
    minute,
    timeStr,
    period,
    politeGreeting,
    isNight,
    isColdOutreachAllowed,
  };
}

function stableHash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) >>> 0;
  }
  return h;
}

export function buildPartnerPitch(partner, _stats = {}, now = new Date()) {
  const name = String(partner?.name || "").trim();
  const id = String(partner?.id || name);
  const short =
    partner?.shortName !== undefined
      ? String(partner.shortName).trim()
      : name;
  const prod = String(partner?.productAcc || "детские товары").trim();
  const segment = String(partner?.segment || "").trim();

  if (id === "opora-kg" || name === "OPORA") {
    return `Здравствуйте, OPORA! Это Акимхан из Kido Desk, ранее скидывал вам ссылку на сайт.\n\nПолучилось посоветоваться? Если актуально, могу прямо сегодня включить вам 2 месяца бесплатно, без комиссий и привязки карты.`;
  }

  if (id === "babyfood-kg" || name === "BabyFood.kg") {
    return `Здравствуйте, BabyFood! Это Акимхан из Kido Desk, мы недавно списывались.\n\nНе хотите на 2 месяца бесплатно выставить детское питание и подгузники? Заявки идут сразу в ваш WhatsApp, без комиссий.`;
  }

  if (id === "azbukadoma-kg" || name === "Азбука Дома") {
    return `Здравствуйте, Азбука Дома! Меня зовут Акимхан, развиваю площадку для мам и пап Бишкека.\n\nНе хотите на 2 месяца бесплатно выставить детские комнаты и кровати? Заявки идут сразу в ваш WhatsApp, без комиссий.`;
  }

  const timeCtx = getBishkekTimeContext(now);
  const variant = stableHash(id) % 3;
  const hello = timeCtx.isNight
    ? "Здравствуйте, извините что пишу так поздно"
    : variant === 1
      ? "Добрый день"
      : "Здравствуйте";
  const greet = short ? `${hello}, ${short}!` : `${hello}!`;

  if (segment === "official") {
    const officialVariants = [
      `${greet} Меня зовут Акимхан, развиваю площадку для мам и пап Бишкека.\n\nНе хотите на 2 месяца бесплатно разместить ${prod}? Переходы идут сразу на ваш сайт и WhatsApp, без комиссий.`,
      `${greet} Я Акимхан, развиваю сервис Kido Desk для родителей Бишкека.\n\nНе хотите на 2 месяца бесплатно показать ${prod} нашей аудитории мам? Заявки и переходы идут сразу к вам, без комиссий.`,
      `${greet} Меня зовут Акимхан, делаю площадку Kido Desk для мам и пап Бишкека.\n\nХотите на 2 месяца бесплатно выставить ${prod}? Заявки идут сразу в ваш WhatsApp или на сайт, без комиссий.`,
    ];
    return officialVariants[variant];
  }

  const shopVariants = [
    `${greet} Меня зовут Акимхан, развиваю площадку для мам и пап Бишкека.\n\nНе хотите на 2 месяца бесплатно выставить ${prod}? Заявки идут сразу в ваш WhatsApp, без комиссий.`,
    `${greet} Меня зовут Акимхан, развиваю сервис Kido Desk для родителей Бишкека.\n\nНе хотите на 2 месяца бесплатно выставить ${prod}? Заявки идут сразу в ваш WhatsApp, без комиссий.`,
    `${greet} Я Акимхан, делаю площадку Kido Desk для мам и пап Бишкека.\n\nХотите на 2 месяца бесплатно выставить ${prod}? Покупатели пишут сразу в ваш WhatsApp, без комиссий.`,
  ];
  return shopVariants[variant];
}

const RAW_STORES = [
  // ---- Официальные бренды и дистрибьюторы (12 WhatsApp-ready) ----
  {
    id: "kabrita-kg",
    name: "Kabrita Кыргызстан (ПН Азия)",
    shortName: "Kabrita",
    productAcc: "смеси и каши Kabrita на козьем молоке",
    segment: "official",
    category: "Детское питание на козьем молоке, смеси, каши, пюре",
    phone: "996500378562",
    displayPhone: "+996 500 37-85-62",
    websiteOrIg: "kabrita.kg | @kabrita.kg",
    notes: "Офиц. дистрибьютор PN Holding. Email kabritakg@pnholding.com, ул. Раззакова, 19, оф. 1502",
  },
  {
    id: "yokobaby-kg",
    name: "Yokobaby Кыргызстан",
    shortName: "Yokobaby",
    productAcc: "подгузники Yokobaby",
    segment: "official",
    category: "Подгузники, трусики, детская гигиена",
    phone: "996558055558",
    displayPhone: "+996 558 055 558",
    websiteOrIg: "@yokobaby.kgz | yokobaby-promo.kg",
    notes: "Активны в соцсетях и розыгрышах, отлично под нативные ветки в Threads",
  },
  {
    id: "kdks-group",
    name: "ОсОО «КДКС Групп» (Нэнни / Semper / Sanosan)",
    shortName: "КДКС Групп",
    productAcc: "бренды Нэнни, Semper и Sanosan",
    segment: "official",
    category: "Офиц. дистрибьютор Нэнни, Semper, Sanosan в КР",
    phone: "996770770132",
    displayPhone: "+996 770 770 132",
    websiteOrIg: "kdks.kg",
    notes: "Один контакт закрывает сразу 3 топовых детских бренда",
  },
  {
    id: "bbkitty-kg",
    name: "BB Kitty Кыргызстан",
    shortName: "BB Kitty",
    productAcc: "подгузники BB Kitty",
    segment: "official",
    category: "Подгузники и средства ухода для малышей",
    phone: "996223888088",
    displayPhone: "+996 223 888 088",
    websiteOrIg: "bbkitty.kg | @bbkitty.kg",
    notes: "Официальный представитель в КР (точка в ТРЦ Аламедин Гранд)",
  },
  {
    id: "rustel-agusha",
    name: "«Рустэль» (Агуша)",
    shortName: "Рустэль",
    productAcc: "детское питание Агуша",
    segment: "official",
    category: "Официальный дистрибьютор детского питания «Агуша» в КР",
    phone: "996555700225",
    displayPhone: "+996 555 70-02-25",
    websiteOrIg: "rustel.kg | ул. Тимура Фрунзе, 2",
    notes: "Email department@rustel.kg, гор. +996 312 41-88-77",
  },
  {
    id: "fromjapan-kg",
    name: "From-Japan.kg",
    shortName: "From-Japan",
    productAcc: "японские подгузники Merries и Moony",
    segment: "official",
    category: "Японские подгузники и товары для малышей",
    phone: "996550163333",
    displayPhone: "+996 550 163 333",
    websiteOrIg: "fromjapan.kg",
    notes: "Горячая линия / прямой WhatsApp",
  },
  {
    id: "babyfood-kg",
    name: "BabyFood.kg",
    shortName: "BabyFood",
    productAcc: "детское питание и подгузники",
    segment: "official",
    category: "Подгузники (YokoSun, Joonies), питание (HiPP, Friso, ФрутоНяня)",
    phone: "996700664422",
    displayPhone: "+996 700 664 422",
    websiteOrIg: "babyfood.kg",
    notes: "Тёплый контакт, ранее уже отвечали в чате. Доставка по Бишкеку",
  },
  {
    id: "babyssimo-kg",
    name: "Babyssimo.kg",
    shortName: "Babyssimo",
    productAcc: "детскую косметику и уход для малышей",
    segment: "official",
    category: "Детская косметика и средства ухода для малышей",
    phone: "996550526488",
    displayPhone: "+996 550 52-64-88",
    websiteOrIg: "babyssimo.kg | @babyssimo.kg",
    notes: "Основной фокус — детская косметика и уход (Moony не продают)",
  },
  {
    id: "optobaza-kg",
    name: "Оптобаза (optobaza.kg)",
    shortName: "Оптобаза",
    productAcc: "подгузники и питание",
    segment: "official",
    category: "Опт и розница подгузников (Merries, YokoSun, Joonies) и питания",
    phone: "996701880054",
    displayPhone: "+996 701 88-00-54",
    websiteOrIg: "optobaza.kg | @optobaza.kg",
    notes: "ул. Элебаева, 24. Сильные цены на подгузники в Бишкеке",
  },
  {
    id: "aloe-kg",
    name: "Aloe.kg",
    shortName: "Aloe",
    productAcc: "подгузники Huggies и детский уход",
    segment: "official",
    category: "Подгузники Huggies, детская гигиена и товары для дома",
    phone: "996706489928",
    displayPhone: "+996 706 48-99-28",
    websiteOrIg: "aloe.kg | ул. Безымянная, 4/2",
    notes: "Прямой WhatsApp для заказов. Доп. +996 550 28-27-91",
  },
  {
    id: "neman-farm",
    name: "Неман-Фарм (neman.kg)",
    shortName: "Неман",
    productAcc: "детское питание и подгузники",
    segment: "official",
    category: "Аптечная сеть: Nutrilon, Беллакт, Малютка, ФрутоНяня, подгузники",
    phone: "996554995000",
    displayPhone: "+996 554 99-50-00",
    websiteOrIg: "neman.kg | ул. Садыгалиева, 1",
    notes: "Email nemanpharmacy@gmail.com. Доп. +996 770 99-50-00, +996 505 99-50-00",
  },
  {
    id: "bimed-farm",
    name: "Бимед Фарм (bimed.kg)",
    shortName: "Бимед",
    productAcc: "детское питание и товары для малышей",
    segment: "official",
    category: "Аптечная сеть: детское питание, подгузники, уход, витамины",
    phone: "996995911911",
    displayPhone: "+996 995 91-19-11",
    websiteOrIg: "bimed.kg | ул. Юнусалиева, 88",
    notes: "Сеть аптек по Бишкеку (гор. +996 312 44-20-20)",
  },

  // ---- Детская мебель и матрасы (6) ----
  {
    id: "askona-kg",
    name: "Askona KG",
    shortName: "Askona",
    productAcc: "детские кровати и матрасы",
    segment: "furniture",
    category: "Детские кровати и ортопедические матрасы",
    phone: "996776477722",
    displayPhone: "+996 776 477 722",
    websiteOrIg: "askona.kg",
    notes: "ул. Ахунбаева, 94А / ТЦ Аю Grand",
  },
  {
    id: "azbukadoma-kg",
    name: "Азбука Дома",
    shortName: "Азбука Дома",
    productAcc: "детские комнаты и кровати",
    segment: "furniture",
    category: "Детские комнаты и мебель",
    phone: "996773961888",
    displayPhone: "+996 773 96-18-88",
    websiteOrIg: "azbukadoma.kg | @azbukadoma.kg",
    notes: "ТЦ Аю Grand (WhatsApp Beeline; доп. +996 500 96-18-88)",
  },
  {
    id: "idea-kg",
    name: "IDEA (ideashop.kg)",
    shortName: "IDEA",
    productAcc: "детскую мебель и кроватки",
    segment: "furniture",
    category: "Детская мебель и кровати",
    phone: "996559595010",
    displayPhone: "+996 559 59-50-10",
    websiteOrIg: "ideashop.kg | @ideashop.kg",
    notes: "МебельПарк / ТЦ Аю Grand (доп. +996 221 59-50-10)",
  },
  {
    id: "eurostyle-kg",
    name: "Евростиль",
    shortName: "Евростиль",
    productAcc: "двухъярусные кровати и детские гарнитуры",
    segment: "furniture",
    category: "Детская мебель, двухъярусные кровати",
    phone: "996553132565",
    displayPhone: "+996 553 132 565",
    websiteOrIg: "eurostyle.kg",
    notes: "8 мкр / пр. Жибек Жолу",
  },
  {
    id: "levsha-kg",
    name: "Левша",
    shortName: "Левша",
    productAcc: "детскую мебель на заказ",
    segment: "furniture",
    category: "Детская мебель на заказ",
    phone: "996554443938",
    displayPhone: "+996 554 443 938",
    websiteOrIg: "levha.net.kg",
    notes: "Производство детской мебели",
  },
  {
    id: "sais-kg",
    name: "САИС",
    shortName: "САИС",
    productAcc: "детские кроватки и парты",
    segment: "furniture",
    category: "Детские кроватки, парты и мебель",
    phone: "996550781048",
    displayPhone: "+996 550 781 048",
    websiteOrIg: "sais.kg",
    notes: "Мебель для детей, садов и школ",
  },

  // ---- Крупные сети, коляски и автокресла (8) ----
  {
    id: "yoyo-kg",
    name: "YOYO.kg",
    shortName: "YOYO",
    productAcc: "коляски, кроватки и товары для малышей",
    segment: "chains",
    category: "Коляски, кроватки, игрушки, одежда",
    phone: "996559500500",
    displayPhone: "+996 559 500 500",
    websiteOrIg: "yoyo.kg",
    notes: "Сеть детских магазинов (ЦУМ-2, Asia Mall). Email kyrgyzstan@yoyo.kg",
  },
  {
    id: "babycity-kg",
    name: "BabyCity.kg",
    shortName: "BabyCity",
    productAcc: "коляски, автокресла и детскую мебель",
    segment: "chains",
    category: "Коляски, автокресла, игрушки, мебель",
    phone: "996708080912",
    displayPhone: "+996 708 080 912",
    websiteOrIg: "babycity.kg",
    notes: "ТЦ Весна, 3 этаж",
  },
  {
    id: "tigrulia",
    name: "Тигруля",
    shortName: "Тигруля",
    productAcc: "кроватки, коляски и велосипеды",
    segment: "chains",
    category: "Детские кроватки, коляски, велосипеды",
    phone: "996705923062",
    displayPhone: "+996 705 923 062",
    websiteOrIg: "@tigrulia_magazin",
    notes: "Магазин крупногабаритных детских товаров",
  },
  {
    id: "mama-detki",
    name: "Mama&Detki",
    shortName: "Mama&Detki",
    productAcc: "коляски, автокресла и одежду",
    segment: "chains",
    category: "Коляски, автокресла, игрушки, одежда",
    phone: "996770090405",
    displayPhone: "+996 770 090 405",
    websiteOrIg: "detki.kg",
    notes: "ТЦ Таш-Рабат, 1 этаж, бутик А-20",
  },
  {
    id: "bebik-kg",
    name: "Bebik.kg",
    shortName: "Bebik",
    productAcc: "товары для новорождённых и коляски",
    segment: "chains",
    category: "Коляски, кроватки, товары для новорождённых",
    phone: "996700060938",
    displayPhone: "+996 700 060 938",
    websiteOrIg: "bebik.kg",
    notes: "Интернет-магазин товаров для новорождённых",
  },
  {
    id: "max-kg",
    name: "Max.kg (детский раздел)",
    shortName: "Max.kg",
    productAcc: "детский раздел с подгузниками и игрушками",
    segment: "chains",
    category: "Крупный маркетплейс: Moony, Lovular, коляски, игрушки",
    phone: "996553931111",
    displayPhone: "+996 553 93-11-11",
    websiteOrIg: "max.kg",
    notes: "Доп. +996 500 93-11-11. Партнёрская карточка по детским категориям",
  },
  {
    id: "abi-kg",
    name: "Abi.kg",
    shortName: "Abi.kg",
    productAcc: "детские товары и одежду",
    segment: "chains",
    category: "Детские товары, одежда и игрушки",
    phone: "996505088099",
    displayPhone: "+996 505 088 099",
    websiteOrIg: "abi.kg",
    notes: "Отдел продаж для партнёров",
  },
  {
    id: "elimbar-kg",
    name: "Elimbar.kg",
    shortName: "Elimbar",
    productAcc: "автокресла, самокаты и велосипеды",
    segment: "chains",
    category: "Детские автокресла, самокаты, велосипеды",
    phone: "996708990105",
    displayPhone: "+996 708 990 105",
    websiteOrIg: "elimbar.kg",
    notes: "рынок Аламедин Гранд, отдел 22",
  },

  // ---- Детская одежда и обувь (13) ----
  {
    id: "danababy",
    name: "DanaBaby",
    shortName: "DanaBaby",
    productAcc: "детский трикотаж",
    segment: "clothes",
    category: "Детский трикотаж и одежда",
    phone: "996779766666",
    displayPhone: "+996 779 766 666",
    websiteOrIg: "danababy.pro",
    notes: "Локальный производитель одежды для малышей",
  },
  {
    id: "ilbirs-kg",
    name: "Илбирс",
    shortName: "Илбирс",
    productAcc: "детскую линию одежды Илбирс",
    segment: "clothes",
    category: "Детский трикотаж и одежда",
    phone: "996559990165",
    displayPhone: "+996 559 990 165",
    websiteOrIg: "ilbirs.kg",
    notes: "Фирменная фабрика детской одежды",
  },
  {
    id: "opora-kg",
    name: "OPORA",
    shortName: "OPORA",
    productAcc: "детскую анатомическую обувь OPORA",
    segment: "clothes",
    category: "Детская barefoot-обувь (анатомическая)",
    phone: "996559010306",
    displayPhone: "+996 559 010 306",
    websiteOrIg: "opora-barefoot.com",
    notes: "Тёплый контакт! ул. Коенкозова, 75",
  },
  {
    id: "obuvaika-kg",
    name: "Обувайка",
    shortName: "Обувайка",
    productAcc: "детскую обувь",
    segment: "clothes",
    category: "Детская обувь",
    phone: "996770555632",
    displayPhone: "+996 770 555 632",
    websiteOrIg: "obuvaika.kg",
    notes: "Детский мир, Таш-Рабат, Асанбай",
  },
  {
    id: "zazu-kg",
    name: "ZAZU (Reima KG)",
    shortName: "ZAZU",
    productAcc: "детскую одежду и обувь Reima",
    segment: "clothes",
    category: "Брендовая детская одежда и обувь (Reima)",
    phone: "996770555679",
    displayPhone: "+996 770 555 679",
    websiteOrIg: "@zazu_kg",
    notes: "ТЦ Детский мир, пр. Чуй, 147/4",
  },
  {
    id: "mamontenok-kg",
    name: "Мамонтенок",
    shortName: "Мамонтёнок",
    productAcc: "детскую одежду, Offspring и HiPP",
    segment: "clothes",
    category: "Детская одежда, Offspring, питание HiPP",
    phone: "996223000299",
    displayPhone: "+996 223 000 299",
    websiteOrIg: "@mamontenok_kg | ТРЦ Ала-Арча, 2 этаж",
    notes: "пр. Ч. Айтматова, 299в",
  },
  {
    id: "mirai-kids",
    name: "Mirai Kids",
    shortName: "Mirai Kids",
    productAcc: "детскую одежду Mirai",
    segment: "clothes",
    category: "Детская одежда",
    phone: "996707968868",
    displayPhone: "+996 707 968 868",
    websiteOrIg: "@clo.mirai",
    notes: "ул. Тыныбекова, 21",
  },
  {
    id: "hello-panda",
    name: "Hello Panda",
    shortName: "Hello Panda",
    productAcc: "детскую одежду",
    segment: "clothes",
    category: "Детская одежда",
    phone: "996705669966",
    displayPhone: "+996 705 669 966",
    websiteOrIg: "ул. Киевская, 157",
    notes: "1 этаж, центр города",
  },
  {
    id: "emporio-junior",
    name: "Emporio Junior",
    shortName: "Emporio Junior",
    productAcc: "детскую одежду Emporio Junior",
    segment: "clothes",
    category: "Детская одежда",
    phone: "996551623383",
    displayPhone: "+996 551 623 383",
    websiteOrIg: "ТЦ Детский мир (пр. Чуй, 147/4)",
    notes: "Бутик Е-4",
  },
  {
    id: "palstore-kg",
    name: "PalStore",
    shortName: "PalStore",
    productAcc: "детскую одежду с доставкой",
    segment: "clothes",
    category: "Детская одежда с доставкой",
    phone: "996777212323",
    displayPhone: "+996 777 212 323",
    websiteOrIg: "palstore.kg",
    notes: "Онлайн-магазин с доставкой по Бишкеку",
  },
  {
    id: "sweet-baby",
    name: "Sweet Baby",
    shortName: "Sweet Baby",
    productAcc: "детскую одежду и товары",
    segment: "clothes",
    category: "Детская одежда и товары",
    phone: "996500666316",
    displayPhone: "+996 500 666 316",
    websiteOrIg: "пр. Жибек Жолу, 403",
    notes: "Район ул. Ибраимова",
  },
  {
    id: "aiel",
    name: "АйЭль",
    shortName: "АйЭль",
    productAcc: "детскую одежду",
    segment: "clothes",
    category: "Детская одежда",
    phone: "996555028820",
    displayPhone: "+996 555 028 820",
    websiteOrIg: "ул. Манаса, 232а",
    notes: "Магазин детской одежды в Бишкеке",
  },
  {
    id: "babymar-kg",
    name: "Babymar",
    shortName: "Babymar",
    productAcc: "детскую одежду",
    segment: "clothes",
    category: "Детская одежда",
    phone: "996990333377",
    displayPhone: "+996 990 333 377",
    websiteOrIg: "ул. Исы Ахунбаева, 90А",
    notes: "Магазин детской одежды в Бишкеке",
  },

  // ---- Игрушки, книги, канцтовары и транспорт (14) ----
  {
    id: "magic-toys",
    name: "Magic Toys",
    shortName: "Magic Toys",
    productAcc: "игрушки и конструкторы",
    segment: "toys",
    category: "Детские игрушки, LEGO, развивашки",
    phone: "996705881000",
    displayPhone: "+996 705 881 000",
    websiteOrIg: "magic-toys.kg",
    notes: "Asia Mall, Bishkek Park, Таш-Рабат",
  },
  {
    id: "pepe-kg",
    name: "PEPE",
    shortName: "PEPE",
    productAcc: "игрушки и детский электротранспорт",
    segment: "toys",
    category: "Детские игрушки и электротранспорт",
    phone: "996502662299",
    displayPhone: "+996 502 662 299",
    websiteOrIg: "pepe.kg",
    notes: "7-й мкр, 49/2",
  },
  {
    id: "brandtoys-kg",
    name: "Brandtoys.kg",
    shortName: "Brandtoys",
    productAcc: "брендовые игрушки",
    segment: "toys",
    category: "Брендовые детские игрушки",
    phone: "996772526660",
    displayPhone: "+996 772 526 660",
    websiteOrIg: "brandtoys.kg",
    notes: "Интернет-магазин оригинальных игрушек",
  },
  {
    id: "hobbypark-kg",
    name: "HobbyPark.kg",
    shortName: "HobbyPark",
    productAcc: "развивашки и наборы для творчества",
    segment: "toys",
    category: "Развивающие игрушки и творчество",
    phone: "996553003344",
    displayPhone: "+996 553 003 344",
    websiteOrIg: "hobbypark.kg",
    notes: "B2B/оптовый отдел для партнёрства",
  },
  {
    id: "bookingem-kg",
    name: "Book'ингем",
    shortName: "Book'ингем",
    productAcc: "детские книги и настолки",
    segment: "toys",
    category: "Детские книги, настольные игры, творчество",
    phone: "996550475588",
    displayPhone: "+996 550 475 588",
    websiteOrIg: "bookingem.kg",
    notes: "ул. Анкара, 299",
  },
  {
    id: "mishkindom-kg",
    name: "МишкинДом.kg",
    shortName: "МишкинДом",
    productAcc: "мягкие игрушки и подарки",
    segment: "toys",
    category: "Мягкие игрушки и подарки",
    phone: "996507773027",
    displayPhone: "+996 507 773 027",
    websiteOrIg: "mishkindom.kg",
    notes: "ул. Бектенова, 10",
  },
  {
    id: "mishki-kg",
    name: "Mishki.kg",
    shortName: "Mishki",
    productAcc: "детские игрушки и подарки",
    segment: "toys",
    category: "Детские игрушки и подарки",
    phone: "996501666608",
    displayPhone: "+996 501 666 608",
    websiteOrIg: "ул. Абдрахманова, 137",
    notes: "Магазин игрушек и подарков",
  },
  {
    id: "gadget-kg",
    name: "Gadget.kg",
    shortName: "Gadget.kg",
    productAcc: "детские игры и подарки",
    segment: "toys",
    category: "Детские игрушки, игры и гаджеты",
    phone: "996700916121",
    displayPhone: "+996 700 916 121",
    websiteOrIg: "gadget.kg",
    notes: "ул. Гастелло, 13 / Бета Сторес-2",
  },
  {
    id: "optovik-kg",
    name: "Optovik.kg",
    shortName: "Optovik",
    productAcc: "школьные канцтовары и книги",
    segment: "toys",
    category: "Школьные канцтовары, детские товары и книги",
    phone: "996772888555",
    displayPhone: "+996 772 888 555",
    websiteOrIg: "optovik.kg",
    notes: "ул. Бейшеналиевой, 15/1",
  },
  {
    id: "double-kg",
    name: "Double.kg",
    shortName: "Double",
    productAcc: "канцтовары и творчество для школы",
    segment: "toys",
    category: "Школьные канцтовары и творчество",
    phone: "996770663018",
    displayPhone: "+996 770 663 018",
    websiteOrIg: "double.kg",
    notes: "Канцтовары для школы оптом и в розницу",
  },
  {
    id: "kanztovary-kiev",
    name: "Канцтовары на Киевской",
    shortName: "",
    productAcc: "школьные принадлежности",
    segment: "toys",
    category: "Школьные канцтовары",
    phone: "996755724838",
    displayPhone: "+996 755 724 838",
    websiteOrIg: "ул. Киевская, 96Б",
    notes: "Школьные и офисные принадлежности",
  },
  {
    id: "velo-kg",
    name: "Velo.kg",
    shortName: "Velo.kg",
    productAcc: "детские велосипеды и беговелы",
    segment: "toys",
    category: "Детские велосипеды и самокаты",
    phone: "996550111154",
    displayPhone: "+996 550 111 154",
    websiteOrIg: "velo.kg",
    notes: "ул. Каралаева, 40/4",
  },
  {
    id: "velomesto-kg",
    name: "Velomesto.kg",
    shortName: "Velomesto",
    productAcc: "детские и подростковые велосипеды",
    segment: "toys",
    category: "Детские и подростковые велосипеды",
    phone: "996775227775",
    displayPhone: "+996 775 227 775",
    websiteOrIg: "velomesto.kg",
    notes: "ул. Бакаева, 126 / ул. Медерова, 50/1",
  },
  {
    id: "mishop-kg",
    name: "Mi-Shop.kg",
    shortName: "Mi-Shop",
    productAcc: "самокаты и детский транспорт",
    segment: "toys",
    category: "Детские коляски, самокаты, электротранспорт",
    phone: "996557225429",
    displayPhone: "+996 557 225 429",
    websiteOrIg: "mi-shop.kg",
    notes: "ул. Байтик Баатыра, 13",
  },
];

export function generateSeedPartners(stats = {}) {
  const now = new Date().toISOString();
  return RAW_STORES.map((s) => ({
    ...s,
    status: "new",
    initialPitch: buildPartnerPitch(s, stats),
    messages: [],
    lastContactedAt: null,
    lastIncomingAt: null,
    updatedAt: now,
  }));
}
