(() => {
  const STORAGE_KEY = 'hdrezka_site_lang';
  const SUPPORTED = ['ru', 'uk', 'en'];

  const TRANSLATIONS = {
    en: {
      pageTitleHome: 'HDREZKA — Desktop (Windows) & Android Media Client',
      pageTitlePrivacy: 'Privacy Policy — HDREZKA (Windows & Android)',
      navHome: 'Home',
      navPrivacy: 'Privacy Policy',
      navGithub: 'GitHub',
      navTelegram: 'Telegram',
      heroPill: 'Open-Source · Windows & Android',
      heroTitlePrefix: 'Cinema experience in ',
      heroTitleAccent: 'HDREZKA',
      heroLead:
        'Fast, ad-free unofficial HDRezka client for Windows PC and Android with adaptive HLS playback, multiple voiceovers, smart mirror fallback, and optional Google Drive sync.',
      heroMeta: 'Windows · Android · Sync',
      btnDownload: 'Download Latest Release',
      btnPrivacy: 'Privacy Policy',
      btnGithub: 'GitHub Repository',
      btnTelegram: 'Telegram Channel',
      platformsTitle: 'Windows (PC) & Android Versions',
      platformsSubtitle:
        'Unified Neon Ember Cinema interface and cross-device watch progress synchronization.',
      winBadge: 'Windows PC',
      winFormats: 'Setup .exe · Portable .exe',
      winTitle: 'HDREZKA Desktop for Windows',
      winDesc:
        'Built on Electron & React for high-performance desktop playback with hardware acceleration and local SQLite storage.',
      winItem1: 'Installer (Setup .exe) and Portable version with automatic updates via GitHub Releases.',
      winItem2: 'HLS streaming up to 1080p Ultra / 4K with instant voiceover & quality switching.',
      winItem3: 'Local SQLite library (watch history, resume timestamps, favorites, custom collections).',
      winItem4: 'Smart mirror latency check, Anti-CamRip filtering, and built-in cinema browser.',
      andBadge: 'Android APK',
      andFormats: 'Standalone APK · Auto-Update',
      andTitle: 'HDREZKA Mobile for Android',
      andDesc:
        'Touch-friendly mobile client tailored for smartphones and tablets with seamless sync to your Windows PC.',
      andItem1: 'Touch-optimized Neon Ember interface with adaptive mobile player and episode switcher.',
      andItem2: 'Exact second-by-second playback resume, favorites, and collections synced with PC.',
      andItem3: 'Supports voiceover selection, quality presets, and smart mirror fallback.',
      andItem4: 'Dedicated Android release channel with in-app APK update checks.',
      syncTitle: 'Personal Google Drive Sync (Optional)',
      syncSubtitle:
        'Keep your watch history, resume positions, favorites, and linked devices in sync between Windows and Android.',
      syncCard1Title: 'Minimal Permissions Only',
      syncCard1Text:
        'When you connect your Google account, HDREZKA requests only non-sensitive scopes to create and manage its own sync file inside a dedicated HDREZKA folder.',
      syncCard2Title: 'Zero Developer Servers',
      syncCard2Text:
        'No developer-hosted backend exists. Your OAuth tokens and sync file remain locally on your Windows/Android device and inside your own Google Drive.',
      featuresTitle: 'Key Capabilities',
      featuresSubtitle: 'Designed for smooth watching across desktop and mobile.',
      feat1Title: 'Adaptive HLS Player',
      feat1Text: 'Smooth HLS playback with speed control (0.5x–2.0x), episode menu, and automatic resume.',
      feat2Title: 'Anti-CamRip & HD Priority',
      feat2Text: 'Automatically filters out CAMRip/TS releases when clean HD, FullHD, or 4K streams are available.',
      feat3Title: 'Voiceovers & Critic Reviews',
      feat3Text: 'Switch dubbing studios on the fly and read user comments alongside critic reviews.',
      feat4Title: 'Smart Mirror Health',
      feat4Text: 'Automatic latency testing, fallback data, and background recovery of available mirrors.',
      feat5Title: 'Multilingual UI (RU / UK / EN)',
      feat5Text: 'Full Ukrainian, Russian, and English interface localization on both Windows and Android.',
      feat6Title: 'Open-Source & Transparent',
      feat6Text: 'MIT-licensed public source code with automated GitHub Actions builds and SHA-256 checksums.',
      privacyBack: 'Back to Home',
      privacyTitle: 'Privacy Policy — HDREZKA',
      privacyIntro:
        'HDREZKA is an open-source unofficial media client for Windows (PC) and Android. Your privacy is fundamental: the app runs completely without developer-owned servers or user tracking.',
      privacyPlatformsTitle: '1. Covered Applications (Windows & Android)',
      privacyPlatformsText:
        'This Privacy Policy applies to both the Windows desktop application (Setup and Portable builds) and the Android APK client distributed via our official GitHub repository.',
      privacyDriveTitle: '2. Optional Google Drive Data Access',
      privacyDriveIntro:
        'Google Sign-In is completely optional. If you choose to enable personal Google Drive synchronization on Windows or Android:',
      privacyScopeDriveTitle: 'Minimal File Scope',
      privacyScopeDriveDesc:
        'Allows HDREZKA to create a dedicated HDREZKA folder in your personal Google Drive and read/write only its own sync file (hdrezka-sync.json).',
      privacyScopeEmailTitle: 'Account Email Scope',
      privacyScopeEmailDesc:
        'Displays the connected Google account email inside Settings so you know which account is used for cross-device sync.',
      privacyDriveBullet1:
        'Synced data includes only watch history, playback resume timestamps, favorites, custom collections, and linked device names.',
      privacyDriveBullet2:
        'HDREZKA does NOT access, read, index, or modify any other files or folders in your Google Drive.',
      privacyDriveBullet3:
        'No data is ever sold, shared with third parties, or uploaded to developer-hosted servers.',
      privacyStorageTitle: '3. Local Storage & Direct Transfers',
      privacyStorageText:
        'Watch history, settings, and OAuth tokens are stored locally on your Windows PC or Android device. Sync requests are sent directly from your device to official Google APIs.',
      privacyDeleteTitle: '4. Disconnecting & Deleting Your Data',
      privacyDeleteStep1:
        'On Windows or Android, open Settings -> Personal Google Drive -> Disconnect to immediately remove stored OAuth tokens from the device.',
      privacyDeleteStep2:
        'To erase synced library data from the cloud, delete the HDREZKA folder directly in your Google Drive.',
      privacyDownloadTitle: 'Official Downloads & Source Code',
      privacyDownloadText:
        'Always download Windows (.exe) and Android (.apk) builds only from the official GitHub Releases page.',
      footerCopy: 'HDREZKA Open-Source Client · Windows & Android',
    },
    ru: {
      pageTitleHome: 'HDREZKA — Клиент для Windows (ПК) и Android',
      pageTitlePrivacy: 'Политика конфиденциальности — HDREZKA (Windows и Android)',
      navHome: 'Главная',
      navPrivacy: 'Конфиденциальность',
      navGithub: 'GitHub',
      navTelegram: 'Telegram',
      heroPill: 'Open-Source · Windows и Android',
      heroTitlePrefix: 'Домашний кинотеатр в ',
      heroTitleAccent: 'HDREZKA',
      heroLead:
        'Быстрый неофициальный клиент HDRezka без браузерной рекламы для Windows (ПК) и Android с адаптивным HLS-плеером, выбором озвучек, умными зеркалами и синхронизацией через Google Drive.',
      heroMeta: 'Windows · Android · Sync',
      btnDownload: 'Скачать последнюю версию',
      btnPrivacy: 'Политика конфиденциальности',
      btnGithub: 'Репозиторий GitHub',
      btnTelegram: 'Канал Telegram',
      platformsTitle: 'Версии для Windows (ПК) и Android',
      platformsSubtitle:
        'Единый фирменный стиль Neon Ember Cinema и автоматическая синхронизация прогресса между устройствами.',
      winBadge: 'Windows ПК',
      winFormats: 'Setup .exe · Portable .exe',
      winTitle: 'HDREZKA Desktop для Windows',
      winDesc:
        'Десктопное приложение на базе Electron и React с аппаратным ускорением видео и локальной базой SQLite.',
      winItem1: 'Установщик (Setup .exe) и портативная сборка (Portable .exe) с автообновлением из GitHub Releases.',
      winItem2: 'HLS-воспроизведение до 1080p Ultra / 4K с мгновенным переключением качества и озвучки.',
      winItem3: 'Локальная база SQLite: история просмотров, таймкод паузы до секунды, избранное и коллекции.',
      winItem4: 'Проверка задержки зеркал, фильтр экранок (Anti-CamRip) и встроенный кино-браузер.',
      andBadge: 'Android APK',
      andFormats: 'APK · Автообновление',
      andTitle: 'HDREZKA Mobile для Android',
      andDesc:
        'Удобный мобильный клиент для смартфонов и планшетов с мгновенной синхронизацией с вашим ПК.',
      andItem1: 'Адаптивный сенсорный интерфейс Neon Ember с удобным переключением сезонов и серий.',
      andItem2: 'Единая история просмотра, позиция паузы, избранное и коллекции между Android и Windows.',
      andItem3: 'Выбор озвучки, качества потока и автоматический подбор рабочего зеркала.',
      andItem4: 'Отдельный канал обновлений Android со встроенной проверкой свежих APK.',
      syncTitle: 'Синхронизация через личный Google Drive (по желанию)',
      syncSubtitle:
        'Переносите историю просмотров, таймкоды, избранное и список устройств между ПК на Windows и телефоном на Android.',
      syncCard1Title: 'Только минимальные права',
      syncCard1Text:
        'При подключении Google-аккаунта HDREZKA запрашивает только базовые разрешения для работы со своим файлом синхронизации в отдельной папке HDREZKA.',
      syncCard2Title: 'Никаких серверов разработчика',
      syncCard2Text:
        'У проекта нет собственного бэкенд-сервера: OAuth-токены и данные библиотеки хранятся только на ваших устройствах и в вашем личном Google Drive.',
      featuresTitle: 'Ключевые возможности',
      featuresSubtitle: 'Продуманный функционал для комфортного просмотра на ПК и смартфоне.',
      feat1Title: 'Адаптивный HLS-плеер',
      feat1Text: 'Плавная буферизация, скорость от 0.5x до 2.0x, меню серий поверх видео и автосохранение таймкода.',
      feat2Title: 'Anti-CamRip и приоритет HD',
      feat2Text: 'Автоматически скрывает экранки (CAMRip / TS) при наличии качественных HD, FullHD и 4K потоков.',
      feat3Title: 'Озвучки и рецензии критиков',
      feat3Text: 'Выбор студий дубляжа для всех источников и отзывы зрителей вместе с рецензиями критиков.',
      feat4Title: 'Умная работа с зеркалами',
      feat4Text: 'Тест пинга зеркал, автоматический возврат рабочих доменов и защита от сбоев загрузки.',
      feat5Title: 'Мультиязычность (RU / UK / EN)',
      feat5Text: 'Полный перевод интерфейса на русский, украинский и английский языки на Windows и Android.',
      feat6Title: 'Открытый код и прозрачность',
      feat6Text: 'Исходный код под лицензией MIT, автоматическая сборка в GitHub Actions и контрольные суммы SHA-256.',
      privacyBack: 'На главную',
      privacyTitle: 'Политика конфиденциальности — HDREZKA',
      privacyIntro:
        'HDREZKA — неофициальный клиент с открытым исходным кодом для Windows (ПК) и Android. Приложение работает без серверов разработчика, аналитики и сбора персональных данных.',
      privacyPlatformsTitle: '1. Охватываемые версии (Windows и Android)',
      privacyPlatformsText:
        'Настоящая политика конфиденциальности действует как для десктопной версии под Windows (Setup и Portable), так и для мобильного клиента Android (APK), распространяемых через официальный репозиторий GitHub.',
      privacyDriveTitle: '2. Доступ к Google Drive (только при подключении пользователем)',
      privacyDriveIntro:
        'Вход через Google полностью необязателен. Если вы включаете синхронизацию через личный Google Drive на ПК или Android:',
      privacyScopeDriveTitle: 'Минимальный доступ к файлам',
      privacyScopeDriveDesc:
        'Позволяет приложению создать отдельную папку HDREZKA на вашем Google Drive и работать только со своим файлом синхронизации (hdrezka-sync.json).',
      privacyScopeEmailTitle: 'Email аккаунта',
      privacyScopeEmailDesc:
        'Используется только для отображения подключённого адреса в настройках синхронизации приложения.',
      privacyDriveBullet1:
        'В файл синхронизации сохраняются только история просмотров, таймкоды остановки, избранное, коллекции и названия ваших устройств.',
      privacyDriveBullet2:
        'HDREZKA НЕ читает, не индексирует и не изменяет никакие другие файлы и папки на вашем Google Drive.',
      privacyDriveBullet3:
        'Данные не передаются третьим лицам, не продаются и не отправляются на серверы разработчика.',
      privacyStorageTitle: '3. Локальное хранение и прямой обмен',
      privacyStorageText:
        'История, настройки и OAuth-токены хранятся локально на вашем компьютере или Android-смартфоне. Обмен идёт напрямую между вашим устройством и официальными API Google.',
      privacyDeleteTitle: '4. Отключение и удаление данных',
      privacyDeleteStep1:
        'На Windows или Android откройте Настройки -> Личный Google Drive -> Отключить, чтобы сразу удалить сохранённые токены с устройства.',
      privacyDeleteStep2:
        'Чтобы удалить облачную копию данных, удалите папку HDREZKA непосредственно на вашем Google Drive.',
      privacyDownloadTitle: 'Официальные сборки и исходный код',
      privacyDownloadText:
        'Скачивайте сборки для Windows (.exe) и Android (.apk) только со страницы официальных релизов на GitHub.',
      footerCopy: 'HDREZKA Open-Source Клиент · Windows и Android',
    },
    uk: {
      pageTitleHome: 'HDREZKA — Клієнт для Windows (ПК) та Android',
      pageTitlePrivacy: 'Політика конфіденційності — HDREZKA (Windows та Android)',
      navHome: 'Головна',
      navPrivacy: 'Конфіденційність',
      navGithub: 'GitHub',
      navTelegram: 'Telegram',
      heroPill: 'Open-Source · Windows та Android',
      heroTitlePrefix: 'Домашній кінотеатр у ',
      heroTitleAccent: 'HDREZKA',
      heroLead:
        'Швидкий неофіційний клієнт HDRezka без браузерної реклами для Windows (ПК) та Android з адаптивним HLS-плеєром, вибором озвучок, розумними дзеркалами та синхронізацією через Google Drive.',
      heroMeta: 'Windows · Android · Sync',
      btnDownload: 'Завантажити останню версію',
      btnPrivacy: 'Політика конфіденційності',
      btnGithub: 'Репозиторій GitHub',
      btnTelegram: 'Канал Telegram',
      platformsTitle: 'Версії для Windows (ПК) та Android',
      platformsSubtitle:
        'Єдиний фірмовий стиль Neon Ember Cinema та автоматична синхронізація прогресу між пристроями.',
      winBadge: 'Windows ПК',
      winFormats: 'Setup .exe · Portable .exe',
      winTitle: 'HDREZKA Desktop для Windows',
      winDesc:
        'Десктопний застосунок на базі Electron та React з апаратним прискоренням відео й локальною базою SQLite.',
      winItem1: 'Інсталятор (Setup .exe) та портативна збірка (Portable .exe) з автооновленням із GitHub Releases.',
      winItem2: 'HLS-відтворення до 1080p Ultra / 4K із миттєвим перемиканням якості й озвучки.',
      winItem3: 'Локальна база SQLite: історія переглядів, таймкод паузи до секунди, вибране та колекції.',
      winItem4: 'Перевірка затримки дзеркал, фільтр екранних копій (Anti-CamRip) і вбудований кіно-браузер.',
      andBadge: 'Android APK',
      andFormats: 'APK · Автооновлення',
      andTitle: 'HDREZKA Mobile для Android',
      andDesc:
        'Зручний мобільний клієнт для смартфонів і планшетів із миттєвою синхронізацією з вашим ПК.',
      andItem1: 'Адаптивний сенсорний інтерфейс Neon Ember зі зручним перемиканням сезонів і серій.',
      andItem2: 'Єдина історія перегляду, позиція паузи, вибране та колекції між Android і Windows.',
      andItem3: 'Вибір озвучки, якості потоку та автоматичний підбір робочого дзеркала.',
      andItem4: 'Окремий канал оновлень Android із вбудованою перевіркою свіжих APK.',
      syncTitle: 'Синхронізація через особистий Google Drive (за бажанням)',
      syncSubtitle:
        'Переносьте історію переглядів, таймкоди, вибране та список пристроїв між ПК на Windows і смартфоном на Android.',
      syncCard1Title: 'Лише мінімальні дозволи',
      syncCard1Text:
        'Під час підключення Google-акаунту HDREZKA запитує лише базові дозволи для роботи зі своїм файлом синхронізації в окремій папці HDREZKA.',
      syncCard2Title: 'Жодних серверів розробника',
      syncCard2Text:
        'У проєкту немає власного бекенд-сервера: OAuth-токени й дані бібліотеки зберігаються лише на ваших пристроях та у вашому особистому Google Drive.',
      featuresTitle: 'Ключові можливості',
      featuresSubtitle: 'Продуманий функціонал для комфортного перегляду на ПК та смартфоні.',
      feat1Title: 'Адаптивний HLS-плеєр',
      feat1Text: 'Плавна буферизація, швидкість від 0.5x до 2.0x, меню серій поверх відео та автозбереження таймкоду.',
      feat2Title: 'Anti-CamRip і пріоритет HD',
      feat2Text: 'Автоматично приховує екранки (CAMRip / TS) за наявності якісних HD, FullHD і 4K потоків.',
      feat3Title: 'Озвучки та рецензії критиків',
      feat3Text: 'Вибір студій дубляжу для всіх джерел і відгуки глядачів разом із рецензіями критиків.',
      feat4Title: 'Розумна робота з дзеркалами',
      feat4Text: 'Тест пінгу дзеркал, автоматичне повернення робочих доменів і захист від збоїв завантаження.',
      feat5Title: 'Мультимовність (RU / UK / EN)',
      feat5Text: 'Повний переклад інтерфейсу українською, російською та англійською мовами на Windows і Android.',
      feat6Title: 'Відкритий код і прозорість',
      feat6Text: 'Вихідний код за ліцензією MIT, автоматична збірка в GitHub Actions та контрольні суми SHA-256.',
      privacyBack: 'На головну',
      privacyTitle: 'Політика конфіденційності — HDREZKA',
      privacyIntro:
        'HDREZKA — неофіційний клієнт із відкритим вихідним кодом для Windows (ПК) та Android. Застосунок працює без серверів розробника, аналітики та збору персональних даних.',
      privacyPlatformsTitle: '1. Охоплені версії (Windows та Android)',
      privacyPlatformsText:
        'Ця політика конфіденційності поширюється як на десктопну версію для Windows (Setup та Portable), так і на мобільний клієнт Android (APK), що розповсюджуються через офіційний репозиторій GitHub.',
      privacyDriveTitle: '2. Доступ до Google Drive (лише за бажанням користувача)',
      privacyDriveIntro:
        'Вхід через Google є повністю необов’язковим. Якщо ви вмикаєте синхронізацію через особистий Google Drive на ПК або Android:',
      privacyScopeDriveTitle: 'Мінімальний доступ до файлів',
      privacyScopeDriveDesc:
        'Дозволяє застосунку створити окрему папку HDREZKA на вашому Google Drive і працювати лише зі своїм файлом синхронізації (hdrezka-sync.json).',
      privacyScopeEmailTitle: 'Email акаунту',
      privacyScopeEmailDesc:
        'Використовується лише для відображення підключеної адреси в налаштуваннях синхронізації застосунку.',
      privacyDriveBullet1:
        'У файл синхронізації зберігаються лише історія переглядів, таймкоди зупинки, вибране, колекції та назви ваших пристроїв.',
      privacyDriveBullet2:
        'HDREZKA НЕ читає, не індексує і не змінює жодних інших файлів чи папок на вашому Google Drive.',
      privacyDriveBullet3:
        'Дані не передаються третім особам, не продаються та не надсилаються на сервери розробника.',
      privacyStorageTitle: '3. Локальне зберігання та прямий обмін',
      privacyStorageText:
        'Історія, налаштування та OAuth-токени зберігаються локально на вашому комп’ютері або Android-смартфоні. Обмін відбувається напряму між вашим пристроєм і офіційними API Google.',
      privacyDeleteTitle: '4. Відключення та видалення даних',
      privacyDeleteStep1:
        'На Windows або Android відкрийте Налаштування -> Особистий Google Drive -> Відключити, щоб одразу видалити збережені токени з пристрою.',
      privacyDeleteStep2:
        'Щоб видалити хмарну копію даних, видаліть папку HDREZKA безпосередньо у вашому Google Drive.',
      privacyDownloadTitle: 'Офіційні збірки та вихідний код',
      privacyDownloadText:
        'Завантажуйте збірки для Windows (.exe) та Android (.apk) лише зі сторінки офіційних релізів на GitHub.',
      footerCopy: 'HDREZKA Open-Source Клієнт · Windows та Android',
    },
  };

  function detectLanguage() {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlLang = (params.get('lang') || '').toLowerCase();
      if (SUPPORTED.includes(urlLang)) {
        localStorage.setItem(STORAGE_KEY, urlLang);
        return urlLang;
      }
      const saved = (localStorage.getItem(STORAGE_KEY) || '').toLowerCase();
      if (SUPPORTED.includes(saved)) return saved;
    } catch (_) {}

    const nav = (navigator.language || 'en').toLowerCase();
    if (nav.startsWith('uk')) return 'uk';
    if (nav.startsWith('ru') || nav.startsWith('be')) return 'ru';
    return 'en';
  }

  function applyLanguage(lang) {
    const chosen = SUPPORTED.includes(lang) ? lang : 'en';
    const dict = TRANSLATIONS[chosen];

    document.documentElement.lang = chosen;

    const page = document.body.getAttribute('data-page');
    if (page === 'privacy') {
      document.title = dict.pageTitlePrivacy;
    } else {
      document.title = dict.pageTitleHome;
    }

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key && Object.prototype.hasOwnProperty.call(dict, key)) {
        el.textContent = dict[key];
      }
    });

    document.querySelectorAll('[data-lang-btn]').forEach((btn) => {
      const btnLang = btn.getAttribute('data-lang-btn');
      btn.setAttribute('aria-pressed', String(btnLang === chosen));
    });

    try {
      localStorage.setItem(STORAGE_KEY, chosen);
    } catch (_) {}
  }

  document.addEventListener('DOMContentLoaded', () => {
    const initial = detectLanguage();
    applyLanguage(initial);

    document.querySelectorAll('[data-lang-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextLang = btn.getAttribute('data-lang-btn');
        if (nextLang) applyLanguage(nextLang);
      });
    });
  });
})();
