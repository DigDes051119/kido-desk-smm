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
  const name = String(partner?.name || "коллеги").trim();
  const timeCtx = getBishkekTimeContext(now);
  const g = timeCtx.politeGreeting;
  const seed = String(partner?.id || name);
  const variant = stableHash(seed) % 4;

  const templates = [
    [
      `${g}, ${name}! Меня зовут Акимхан, я основатель сервиса Kido Desk для родителей в Бишкеке.`,
      ``,
      `Подскажите пожалуйста, вы рассматриваете бесплатное размещение ваших товаров на нашей площадке?`,
    ],
    [
      `${g}, команда ${name}! Меня зовут Акимхан, я являюсь основателем городского сервиса Kido Desk для мам и пап Бишкека.`,
      ``,
      `Интересно ли вам бесплатно показать свой ассортимент родителям у нас на площадке?`,
    ],
    [
      `${g}! Меня зовут Акимхан, я основатель проекта Kido Desk в Бишкеке, обращаюсь к ${name}.`,
      ``,
      `Можно задать короткий вопрос насчёт бесплатной витрины для ваших детских товаров?`,
    ],
    [
      `${g}, ${name}! Меня зовут Акимхан, я основатель сервиса Kido Desk для семей Бишкека.`,
      ``,
      `Подскажите, удобно ли вам рассмотреть бесплатное размещение вашего магазина у нас?`,
    ],
  ];

  return templates[variant].join("\n");
}

const RAW_STORES = [
  {
    id: "yoyo-kg",
    name: "YOYO.kg",
    category: "Коляски, кроватки, игрушки, одежда",
    phone: "996559500500",
    displayPhone: "+996 559 500 500",
    websiteOrIg: "yoyo.kg",
    notes: "Сеть детских магазинов (ЦУМ-2, Asia Mall)",
  },
  {
    id: "magic-toys",
    name: "Magic Toys",
    category: "Детские игрушки, LEGO, развивашки",
    phone: "996705881000",
    displayPhone: "+996 705 881 000",
    websiteOrIg: "magic-toys.kg",
    notes: "Asia Mall, Bishkek Park, Таш-Рабат",
  },
  {
    id: "pepe-kg",
    name: "PEPE",
    category: "Детские игрушки и электротранспорт",
    phone: "996502662299",
    displayPhone: "+996 502 662 299",
    websiteOrIg: "pepe.kg",
    notes: "7-й мкр, 49/2",
  },
  {
    id: "babycity-kg",
    name: "BabyCity.kg",
    category: "Коляски, автокресла, игрушки, мебель",
    phone: "996708080912",
    displayPhone: "+996 708 080 912",
    websiteOrIg: "babycity.kg",
    notes: "ТЦ Весна, 3 этаж",
  },
  {
    id: "tigrulia",
    name: "Тигруля",
    category: "Детские кроватки, коляски, велосипеды",
    phone: "996705923062",
    displayPhone: "+996 705 923 062",
    websiteOrIg: "@tigrulia_magazin",
    notes: "Магазин крупногабаритных детских товаров",
  },
  {
    id: "danababy",
    name: "DanaBaby",
    category: "Детский трикотаж и одежда",
    phone: "996779766666",
    displayPhone: "+996 779 766 666",
    websiteOrIg: "danababy.pro",
    notes: "Производитель и магазин одежды для малышей",
  },
  {
    id: "aiel",
    name: "АйЭль",
    category: "Детская одежда",
    phone: "996555028820",
    displayPhone: "+996 555 028 820",
    websiteOrIg: "ул. Манаса, 232а",
    notes: "Магазин детской одежды в Бишкеке",
  },
  {
    id: "hello-panda",
    name: "Hello Panda",
    category: "Детская одежда",
    phone: "996705669966",
    displayPhone: "+996 705 669 966",
    websiteOrIg: "ул. Киевская, 157",
    notes: "1 этаж, центр города",
  },
  {
    id: "emporio-junior",
    name: "Emporio Junior",
    category: "Детская одежда",
    phone: "996551623383",
    displayPhone: "+996 551 623 383",
    websiteOrIg: "ТЦ Детский мир (пр. Чуй, 147/4)",
    notes: "Бутик Е-4",
  },
  {
    id: "palstore-kg",
    name: "PalStore",
    category: "Детская одежда с доставкой",
    phone: "996777212323",
    displayPhone: "+996 777 212 323",
    websiteOrIg: "palstore.kg",
    notes: "Онлайн-магазин с доставкой по Бишкеку",
  },
  {
    id: "sweet-baby",
    name: "Sweet Baby",
    category: "Детская одежда и товары",
    phone: "996500666316",
    displayPhone: "+996 500 666 316",
    websiteOrIg: "пр. Жибек Жолу, 403",
    notes: "Район ул. Ибраимова",
  },
  {
    id: "obuvaika-kg",
    name: "Обувайка",
    category: "Детская обувь",
    phone: "996770555632",
    displayPhone: "+996 770 555 632",
    websiteOrIg: "obuvaika.kg",
    notes: "Детский мир, Таш-Рабат, Асанбай",
  },
  {
    id: "opora-kg",
    name: "OPORA",
    category: "Детская обувь",
    phone: "996559010306",
    displayPhone: "+996 559 010 306",
    websiteOrIg: "opora-barefoot.com",
    notes: "ул. Коенкозова, 75",
  },
  {
    id: "brandtoys-kg",
    name: "Brandtoys.kg",
    category: "Брендовые детские игрушки",
    phone: "996772526660",
    displayPhone: "+996 772 526 660",
    websiteOrIg: "brandtoys.kg",
    notes: "Интернет-магазин игрушек",
  },
  {
    id: "hobbypark-kg",
    name: "HobbyPark.kg",
    category: "Развивающие игрушки и творчество",
    phone: "996553003344",
    displayPhone: "+996 553 003 344",
    websiteOrIg: "hobbypark.kg",
    notes: "B2B/оптовый отдел для партнёрства",
  },
  {
    id: "abi-kg",
    name: "Abi.kg",
    category: "Детские товары, одежда и игрушки",
    phone: "996505088099",
    displayPhone: "+996 505 088 099",
    websiteOrIg: "abi.kg",
    notes: "Отдел продаж",
  },
  {
    id: "babyfood-kg",
    name: "BabyFood.kg",
    category: "Подгузники, питание и уход",
    phone: "996700664422",
    displayPhone: "+996 700 664 422",
    websiteOrIg: "babyfood.kg",
    notes: "Доставка по Бишкеку",
  },
  {
    id: "fromjapan-kg",
    name: "From-Japan.kg",
    category: "Японские подгузники и товары для малышей",
    phone: "996550163333",
    displayPhone: "+996 550 163 333",
    websiteOrIg: "fromjapan.kg",
    notes: "Горячая линия / WhatsApp",
  },
  {
    id: "bbkitty-kg",
    name: "BB Kitty Кыргызстан",
    category: "Подгузники и товары для малышей",
    phone: "996223888088",
    displayPhone: "+996 223 888 088",
    websiteOrIg: "bbkitty.kg",
    notes: "Официальный представитель",
  },
  {
    id: "levsha-kg",
    name: "Левша",
    category: "Детская мебель на заказ",
    phone: "996554443938",
    displayPhone: "+996 554 443 938",
    websiteOrIg: "levha.net.kg",
    notes: "Производство детской мебели",
  },
  {
    id: "mama-detki",
    name: "Mama&Detki",
    category: "Коляски, автокресла, игрушки, одежда",
    phone: "996770090405",
    displayPhone: "+996 770 090 405",
    websiteOrIg: "detki.kg",
    notes: "ТЦ Таш-Рабат, 1 этаж, бутик А-20",
  },
  {
    id: "bebik-kg",
    name: "Bebik.kg",
    category: "Коляски, кроватки, товары для новорожденных",
    phone: "996700060938",
    displayPhone: "+996 700 060 938",
    websiteOrIg: "bebik.kg",
    notes: "Интернет-магазин товаров для новорожденных",
  },
  {
    id: "babymar-kg",
    name: "Babymar",
    category: "Детская одежда",
    phone: "996990333377",
    displayPhone: "+996 990 333 377",
    websiteOrIg: "ул. Исы Ахунбаева, 90А",
    notes: "Магазин детской одежды в Бишкеке",
  },
  {
    id: "zazu-kg",
    name: "ZAZU (Reima KG)",
    category: "Брендовая детская одежда и обувь",
    phone: "996770555679",
    displayPhone: "+996 770 555 679",
    websiteOrIg: "@zazu_kg",
    notes: "ТЦ Детский мир, пр. Чуй, 147/4",
  },
  {
    id: "mamontenok-kg",
    name: "Мамонтенок",
    category: "Детская одежда",
    phone: "996223000299",
    displayPhone: "+996 223 000 299",
    websiteOrIg: "ТРЦ Ала-Арча, 2 этаж",
    notes: "пр. Ч. Айтматова, 299в",
  },
  {
    id: "mirai-kids",
    name: "Mirai Kids",
    category: "Детская одежда",
    phone: "996707968868",
    displayPhone: "+996 707 968 868",
    websiteOrIg: "@clo.mirai",
    notes: "ул. Тыныбекова, 21",
  },
  {
    id: "ilbirs-kg",
    name: "Илбирс",
    category: "Детский трикотаж и одежда",
    phone: "996559990165",
    displayPhone: "+996 559 990 165",
    websiteOrIg: "ilbirs.kg",
    notes: "Фирменная фабрика детской одежды",
  },
  {
    id: "mishkindom-kg",
    name: "МишкинДом.kg",
    category: "Мягкие игрушки и подарки",
    phone: "996507773027",
    displayPhone: "+996 507 773 027",
    websiteOrIg: "mishkindom.kg",
    notes: "ул. Бектенова, 10",
  },
  {
    id: "mishki-kg",
    name: "Mishki.kg",
    category: "Детские игрушки и подарки",
    phone: "996501666608",
    displayPhone: "+996 501 666 608",
    websiteOrIg: "ул. Абдрахманова, 137",
    notes: "Магазин игрушек и подарков",
  },
  {
    id: "gadget-kg",
    name: "Gadget.kg",
    category: "Детские игрушки, игры и гаджеты",
    phone: "996700916121",
    displayPhone: "+996 700 916 121",
    websiteOrIg: "gadget.kg",
    notes: "ул. Гастелло, 13 / Бета Сторес-2",
  },
  {
    id: "bookingem-kg",
    name: "Book'ингем",
    category: "Детские книги, настольные игры, творчество",
    phone: "996550475588",
    displayPhone: "+996 550 475 588",
    websiteOrIg: "bookingem.kg",
    notes: "ул. Анкара, 299",
  },
  {
    id: "optovik-kg",
    name: "Optovik.kg",
    category: "Школьные канцтовары, детские товары и книги",
    phone: "996772888555",
    displayPhone: "+996 772 888 555",
    websiteOrIg: "optovik.kg",
    notes: "ул. Бейшеналиевой, 15/1",
  },
  {
    id: "double-kg",
    name: "Double.kg",
    category: "Школьные канцтовары и творчество",
    phone: "996770663018",
    displayPhone: "+996 770 663 018",
    websiteOrIg: "double.kg",
    notes: "Канцтовары для школы оптом и в розницу",
  },
  {
    id: "kanztovary-kiev",
    name: "Канцтовары на Киевской",
    category: "Школьные канцтовары",
    phone: "996755724838",
    displayPhone: "+996 755 724 838",
    websiteOrIg: "ул. Киевская, 96Б",
    notes: "Школьные и офисные принадлежности",
  },
  {
    id: "velo-kg",
    name: "Velo.kg",
    category: "Детские велосипеды и самокаты",
    phone: "996550111154",
    displayPhone: "+996 550 111 154",
    websiteOrIg: "velo.kg",
    notes: "ул. Каралаева, 40/4",
  },
  {
    id: "velomesto-kg",
    name: "Velomesto.kg",
    category: "Детские и подростковые велосипеды",
    phone: "996775227775",
    displayPhone: "+996 775 227 775",
    websiteOrIg: "velomesto.kg",
    notes: "ул. Бакаева, 126 / ул. Медерова, 50/1",
  },
  {
    id: "mishop-kg",
    name: "Mi-Shop.kg",
    category: "Детские коляски, самокаты, электротранспорт",
    phone: "996557225429",
    displayPhone: "+996 557 225 429",
    websiteOrIg: "mi-shop.kg",
    notes: "ул. Байтик Баатыра, 13",
  },
  {
    id: "elimbar-kg",
    name: "Elimbar.kg",
    category: "Детские автокресла, самокаты, велосипеды",
    phone: "996708990105",
    displayPhone: "+996 708 990 105",
    websiteOrIg: "elimbar.kg",
    notes: "рынок Аламедин Гранд, отдел 22",
  },
  {
    id: "askona-kg",
    name: "Askona KG",
    category: "Детские кровати и ортопедические матрасы",
    phone: "996776477722",
    displayPhone: "+996 776 477 722",
    websiteOrIg: "askona.kg",
    notes: "ул. Ахунбаева, 94А / ТЦ Аю Grand",
  },
  {
    id: "idea-kg",
    name: "IDEA (ideashop.kg)",
    category: "Детская мебель и кровати",
    phone: "996559595010",
    displayPhone: "+996 559 595 010",
    websiteOrIg: "ideashop.kg",
    notes: "МебельПарк / ТЦ Аю Grand",
  },
  {
    id: "eurostyle-kg",
    name: "Евростиль",
    category: "Детская мебель, двухъярусные кровати",
    phone: "996553132565",
    displayPhone: "+996 553 132 565",
    websiteOrIg: "eurostyle.kg",
    notes: "8 мкр / пр. Жибек-Жолу",
  },
  {
    id: "azbukadoma-kg",
    name: "Азбука Дома",
    category: "Детские комнаты и мебель",
    phone: "996500961888",
    displayPhone: "+996 500 961 888",
    websiteOrIg: "azbukadoma.kg",
    notes: "ТЦ Аю Grand / СК Монолит",
  },
  {
    id: "sais-kg",
    name: "САИС",
    category: "Детские кроватки, парты и мебель",
    phone: "996550781048",
    displayPhone: "+996 550 781 048",
    websiteOrIg: "sais.kg",
    notes: "Мебель для детей, садов и школ",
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
