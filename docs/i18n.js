(() => {
  const STORAGE_KEY = 'hdrezka_site_lang';
  const WINTER_STORAGE_KEY = 'hdrezka_site_winter';
  const SUPPORTED = ['ru', 'uk', 'en'];
  const INITIAL_VISIBLE_RELEASES = 8;
  const GITHUB_RELEASES_API =
    'https://api.github.com/repos/KDGOfficial/HDRezka-App/releases?per_page=30';

  const TRANSLATIONS = {
    en: {
      pageTitleHome: 'HDREZKA — Desktop (Windows) & Android Media Client',
      pageTitlePrivacy: 'Privacy Policy — HDREZKA (Windows & Android)',
      navHome: 'Home',
      navSections: 'Sections',
      navShots: 'Screenshots',
      navChangelog: 'Changelog',
      navAuthor: 'Author',
      navPrivacy: 'Privacy Policy',
      navGithub: 'GitHub',
      navTelegram: 'Telegram',
      winterToggle: 'Winter',
      heroPill: 'Open-Source · Windows & Android',
      heroTitlePrefix: 'Cinema experience in ',
      heroTitleAccent: 'HDREZKA',
      heroLead:
        'Fast, ad-free unofficial HDRezka client for Windows PC and Android with adaptive HLS playback, multiple voiceovers, smart mirror fallback, and optional Google Drive sync.',
      heroMeta: 'Windows · Android · Sync',
      btnDownload: 'Download Latest Release',
      btnPrivacy: 'Privacy Policy',
      btnGithub: 'GitHub Repository',
      btnTelegram: 'Telegram Group @HDRezkaPC',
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
      sectionsTitle: 'App Sections & Modes',
      sectionsSubtitle:
        'Dedicated spaces for co-watching, tracking premieres, personalized picks, and ad-free discovery.',
      sec1Badge: 'Social · PC & Android',
      sec1Title: 'Watch Together',
      sec1Desc:
        'Cross-platform rooms with zero-config Cloud Relay, live open lobbies, two-way pause/seek sync, voice chat (PTT or open mic) with movie auto-ducking, in-player chat, and host mute/kick controls.',
      sec2Badge: 'My Library',
      sec2Title: 'Wishlist & Countdown',
      sec2Desc:
        'Wide cinema cards with automatic internet release date lookup, live countdowns to premiere, trailer previews, and instant notifications when clean HD streams arrive.',
      sec3Badge: 'Premieres',
      sec3Title: 'Coming Soon',
      sec3Desc:
        'Dedicated non-overlapping category for upcoming movies and series with instant trailer playback and one-click Wishlist saving.',
      sec4Badge: 'Recommendations',
      sec4Title: 'What to Watch',
      sec4Desc:
        'Personalized movie and series recommendations tailored to your selected genres and viewing tastes.',
      sec5Badge: 'Discovery',
      sec5Title: 'Smart Search & Trailers',
      sec5Desc:
        'Instant content-type filters (movies, series, cartoons, anime), dedicated trailer search, and discovery of unreleased titles.',
      sec6Badge: 'Fallback Mode',
      sec6Title: 'Built-in Cinema Browser',
      sec6Desc:
        'Dark-themed in-app browser with ad pop-up blocking and one-click "Open in Player" playback for any found title.',
      shotsTitle: 'App Screenshots (Windows & Android)',
      shotsSubtitle: 'Real interface captures from the desktop and mobile versions. Click any screenshot to enlarge.',
      shotZoom: 'Zoom',
      shotClose: 'Close',
      shot1Title: 'Windows PC — Home Showcase',
      shot1Desc: 'Neon Ember Cinema layout, hero premieres carousel, Spotlight search, and popular releases.',
      shot2Title: 'Windows PC — Settings & Cross-Device Sync',
      shot2Desc: 'PC ↔ Android auto-sync settings, personal Google Drive connection, and mirror diagnostics.',
      shot3Title: 'Android — Mobile Interface',
      shot3Desc: 'Touch-adapted home feed, poster cards, and bottom navigation bar for smartphones.',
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
      feat7Title: 'Zero On-Screen & Audio Ads',
      feat7Text:
        'Removes injected video ads, filters ad-bearing casino dubs, and prioritizes clean direct HLS streams (HDRezka, Collaps, Kodik).',
      feat8Title: '6 Dark Palettes, Light & Winter Theme',
      feat8Text:
        'Choose from 6 dark palettes (Neon Ember, Nordic, Forest, Ocean, Amethyst, Graphite), Light Mode, or animated Winter Theme 2027 with garlands and snowfall.',
      feat9Title: 'Flexible Player & Window Controls',
      feat9Text:
        'Customizable top/bottom player menu, PiP window presets, Escape-to-exit fullscreen, and dedicated window controls.',
      changelogTitle: 'Version History & Full Changelog',
      changelogSubtitle:
        'Every desktop and Android release in chronological order with detailed change notes.',
      filterAll: 'All Releases',
      filterDesktop: 'Windows PC',
      filterAndroid: 'Android APK',
      searchPlaceholder: 'Search version or feature...',
      changelogEmpty: 'No releases match your current filter.',
      changelogLoading: 'Loading release history...',
      changelogShowAll: 'Show all releases',
      changelogShowLess: 'Collapse list',
      changelogCountTpl: 'Showing {shown} of {total}',
      badgeDesktop: 'Windows PC',
      badgeAndroid: 'Android APK',
      badgeStable: 'Stable',
      badgePre: 'Dev / Pre-release',
      releaseLink: 'GitHub Release →',
      authorTitle: 'Author & Community',
      authorSubtitle: 'Direct contact with the developer and official Telegram group for news, updates, and feedback.',
      authorBadge: 'First App · Creator',
      authorRole: 'Systems & Desktop Software Engineer · AI & Telegram Bots',
      authorFirstApp:
        'HDRezkaPC is my very first application! Built to watch movies and series comfortably on Windows PC and Android without ads.',
      authorGithubInfo:
        'GitHub (@KDGOfficial): 40+ repositories — C++, Python, TypeScript, Electron, Win32 & AI projects.',
      authorEmailLabel: 'Developer Email:',
      authorYoutube: 'YouTube · KanalDobrogoGamera',
      authorTelegram: 'Author Telegram · @kdg_manager',
      authorGithub: 'GitHub · KDGOfficial',
      tgTitle: 'Official Telegram Group',
      tgDesc:
        'Announcements of new Windows & Android versions, mirror status updates, bug reports, and live community support.',
      tgJoinBtn: 'Join @HDRezkaPC',
      privacyBack: 'Back to Home',
      privacyTitle: 'Privacy Policy — HDREZKA',
      privacyIntro:
        'HDREZKA is an open-source unofficial media client for Windows (PC) and Android. Your privacy is fundamental: the app runs completely without developer-owned servers or user tracking.',
      privacyPlatformsTitle: '1. Covered Applications (Windows & Android)',
      privacyPlatformsText:
        'This Privacy Policy applies to both the Windows desktop application (Setup and Portable builds) and the Android APK client distributed via our official GitHub repository.',
      privacyDriveTitle: '2. Optional Google Drive Data Access',
      privacyDriveIntro:
        'Google Sign-In is completely optional. If you choose to enable personal Google Drive synchronization and cloud backup on Windows or Android:',
      privacyScopeDriveTitle: 'Minimal File Scope',
      privacyScopeDriveDesc:
        'Allows HDREZKA to create a dedicated HDREZKA folder in your personal Google Drive and read/write only its own sync file (hdrezka-sync.json).',
      privacyScopeEmailTitle: 'Account Email Scope',
      privacyScopeEmailDesc:
        'Displays the connected Google account email inside Settings so you know which account is used for cross-device sync.',
      privacyDriveBullet1:
        'Synced data includes only watch history, playback resume timestamps, favorites, wishlist, custom collections, interests, and linked device names — enabling automatic sync and cloud restoration on a new device.',
      privacyDriveBullet2:
        'HDREZKA does NOT access, read, index, or modify any other files or folders in your Google Drive.',
      privacyDriveBullet3:
        'No data is ever sold, shared with third parties, or uploaded to developer-hosted servers.',
      privacyStorageTitle: '3. Local Storage, Android Device Backup & Direct Transfers',
      privacyStorageText:
        'Watch history, settings, and OAuth tokens are stored locally on your Windows PC or Android device. Sync requests are sent directly from your device to official Google APIs.',
      privacyStorageAndroidBackup:
        'On Android, HDREZKA automatically keeps a local library backup file (Documents/HDREZKA/hdrezka-backup.json) and an app-private backup copy eligible for Android Auto Backup so your history, favorites, collections, profiles, and settings survive APK uninstall/reinstall. OAuth tokens and secrets are NEVER written to the public Documents/HDREZKA/hdrezka-backup.json file.',
      privacyDeleteTitle: '4. Disconnecting & Deleting Your Data',
      privacyDeleteStep1:
        'On Windows or Android, open Settings -> Personal Google Drive -> Disconnect to immediately remove stored OAuth tokens from the device.',
      privacyDeleteStep2:
        'To erase synced library data from the cloud, delete the HDREZKA folder directly in your Google Drive.',
      privacyDeleteStep3:
        'To remove the local Android backup file, delete Documents/HDREZKA/hdrezka-backup.json using your device’s Files app.',
      privacyContactTitle: '5. Developer Contact & Community',
      privacyContactText:
        'Questions about privacy or app builds? Contact the developer KDG (@KDGOfficial) directly or join the Telegram group:',
      privacyDownloadTitle: 'Official Downloads & Source Code',
      privacyDownloadText:
        'Always download Windows (.exe) and Android (.apk) builds only from the official GitHub Releases page.',
      footerCopy: 'HDREZKA Open-Source Client · Windows & Android · by KDG',
    },
    ru: {
      pageTitleHome: 'HDREZKA — Клиент для Windows (ПК) и Android',
      pageTitlePrivacy: 'Политика конфиденциальности — HDREZKA (Windows и Android)',
      navHome: 'Главная',
      navSections: 'Разделы',
      navShots: 'Скриншоты',
      navChangelog: 'История версий',
      navAuthor: 'Об авторе',
      navPrivacy: 'Конфиденциальность',
      navGithub: 'GitHub',
      navTelegram: 'Telegram',
      winterToggle: 'Зима',
      heroPill: 'Open-Source · Windows и Android',
      heroTitlePrefix: 'Домашний кинотеатр в ',
      heroTitleAccent: 'HDREZKA',
      heroLead:
        'Быстрый неофициальный клиент HDRezka без браузерной рекламы для Windows (ПК) и Android с адаптивным HLS-плеером, выбором озвучек, умными зеркалами и синхронизацией через Google Drive.',
      heroMeta: 'Windows · Android · Sync',
      btnDownload: 'Скачать последнюю версию',
      btnPrivacy: 'Политика конфиденциальности',
      btnGithub: 'Репозиторий GitHub',
      btnTelegram: 'Группа Telegram @HDRezkaPC',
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
      sectionsTitle: 'Разделы и режимы приложения',
      sectionsSubtitle:
        'Продуманные разделы для совместного просмотра, отслеживания премьер, подбора фильмов и удобного поиска.',
      sec1Badge: 'Совместный просмотр · ПК и Android',
      sec1Title: 'Смотрим вместе (Watch Together)',
      sec1Desc:
        'Кроссплатформенные комнаты через Cloud Relay без настройки, открытые лобби, двусторонняя синхронизация паузы и перемотки, голосовой чат (рация PTT или открытый микрофон) с приглушением фильма, текстовый чат и модерация ведущего.',
      sec2Badge: 'Моя библиотека',
      sec2Title: 'Желаемое и таймер премьер',
      sec2Desc:
        'Широкие кинокарточки с автоматическим поиском даты выхода в сети, живым обратным отсчётом до премьеры, предпросмотром трейлеров и уведомлением о выходе в чистом HD.',
      sec3Badge: 'Премьеры',
      sec3Title: 'Скоро выйдет',
      sec3Desc:
        'Отдельная категория ожидаемых фильмов и сериалов без дублей, с быстрым запуском трейлера и добавлением в «Желаемое» в один клик.',
      sec4Badge: 'Рекомендации',
      sec4Title: 'Что посмотреть',
      sec4Desc:
        'Персональные рекомендации фильмов и сериалов, подобранные по вашим любимым жанрам и интересам.',
      sec5Badge: 'Поиск',
      sec5Title: 'Умный поиск и трейлеры',
      sec5Desc:
        'Мгновенные фильтры по типу контента (фильмы, сериалы, мультфильмы, аниме), поиск трейлеров и нахождение невышедших релизов.',
      sec6Badge: 'Резервный режим',
      sec6Title: 'Встроенный кино-браузер',
      sec6Desc:
        'Тёмный встроенный браузер с блокировкой рекламных всплывающих окон и кнопкой «Открыть в плеере» для найденного фильма.',
      shotsTitle: 'Скриншоты приложения (ПК и Android)',
      shotsSubtitle: 'Реальные кадры интерфейса десктопной и мобильной версий. Нажмите на скриншот, чтобы увеличить.',
      shotZoom: 'Увеличить',
      shotClose: 'Закрыть',
      shot1Title: 'Windows ПК — Главный экран',
      shot1Desc: 'Стиль Neon Ember Cinema, карусель премьер, быстрый поиск и подборка новинок.',
      shot2Title: 'Windows ПК — Настройки и синхронизация',
      shot2Desc: 'Автосинхронизация ПК ↔ Android, подключение личного Google Диска и настройки зеркал.',
      shot3Title: 'Android — Мобильный интерфейс',
      shot3Desc: 'Сенсорная лента, адаптивные карточки фильмов и нижняя панель навигации на смартфоне.',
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
      feat7Title: 'Никакой рекламы на экране и в звуке',
      feat7Text:
        'Вырезает рекламные видеовставки, отфильтровывает озвучки с рекламой казино и отдаёт приоритет чистым прямым HLS-потокам (HDRezka, Collaps, Kodik).',
      feat8Title: '6 тёмных палитр, светлая и зимняя тема',
      feat8Text:
        'Выбирайте из 6 тёмных палитр (Neon Ember, Nordic, Forest, Ocean, Amethyst, Graphite), светлой темы или анимированной Зимней темы 2027 с гирляндой и снегопадом.',
      feat9Title: 'Гибкий плеер и управление окном',
      feat9Text:
        'Настраиваемое нижнее или верхнее меню плеера, пресеты размера окна PiP, выход из полноэкранного режима по Escape и удобные кнопки окна.',
      changelogTitle: 'Полная история версий и изменений',
      changelogSubtitle:
        'Все релизы для Windows и Android в хронологическом порядке с подробным списком изменений.',
      filterAll: 'Все версии',
      filterDesktop: 'Windows ПК',
      filterAndroid: 'Android APK',
      searchPlaceholder: 'Поиск версии или функции...',
      changelogEmpty: 'По заданному фильтру релизы не найдены.',
      changelogLoading: 'Загрузка истории релизов...',
      changelogShowAll: 'Показать все релизы',
      changelogShowLess: 'Свернуть список',
      changelogCountTpl: 'Показано {shown} из {total}',
      badgeDesktop: 'Windows ПК',
      badgeAndroid: 'Android APK',
      badgeStable: 'Stable',
      badgePre: 'Dev / Pre-release',
      releaseLink: 'Релиз на GitHub →',
      authorTitle: 'Об авторе и сообщество',
      authorSubtitle: 'Прямая связь с разработчиком и официальная группа Telegram для новостей, обновлений и обратной связи.',
      authorBadge: 'Первое приложение',
      authorRole: 'Системный и desktop-разработчик · AI и Telegram-боты',
      authorFirstApp:
        'HDRezkaPC — это моё первое приложение! Сделал его для удобного просмотра фильмов и сериалов на ПК и Android без рекламы.',
      authorGithubInfo:
        'Профиль GitHub (@KDGOfficial): 40+ репозиториев — C++, Python, TypeScript, Electron, Win32 и AI-проекты.',
      authorEmailLabel: 'Почта разработчика:',
      authorYoutube: 'YouTube · KanalDobrogoGamera',
      authorTelegram: 'Telegram автора · @kdg_manager',
      authorGithub: 'GitHub · KDGOfficial',
      tgTitle: 'Официальная группа Telegram',
      tgDesc:
        'Выход новых версий для ПК и Android, статус зеркал, баг-репорты, идеи и общение с автором и пользователями.',
      tgJoinBtn: 'Перейти в @HDRezkaPC',
      privacyBack: 'На главную',
      privacyTitle: 'Политика конфиденциальности — HDREZKA',
      privacyIntro:
        'HDREZKA — неофициальный клиент с открытым исходным кодом для Windows (ПК) и Android. Приложение работает без серверов разработчика, аналитики и сбора персональных данных.',
      privacyPlatformsTitle: '1. Охватываемые версии (Windows и Android)',
      privacyPlatformsText:
        'Настоящая политика конфиденциальности действует как для десктопной версии под Windows (Setup и Portable), так и для мобильного клиента Android (APK), распространяемых через официальный репозиторий GitHub.',
      privacyDriveTitle: '2. Доступ к Google Drive (только при подключении пользователем)',
      privacyDriveIntro:
        'Вход через Google полностью необязателен. Если вы включаете синхронизацию и облачный резерв через личный Google Drive на ПК или Android:',
      privacyScopeDriveTitle: 'Минимальный доступ к файлам',
      privacyScopeDriveDesc:
        'Позволяет приложению создать отдельную папку HDREZKA на вашем Google Drive и работать только со своим файлом синхронизации (hdrezka-sync.json).',
      privacyScopeEmailTitle: 'Email аккаунта',
      privacyScopeEmailDesc:
        'Используется только для отображения подключённого адреса в настройках синхронизации приложения.',
      privacyDriveBullet1:
        'В файл синхронизации сохраняются только история просмотров, таймкоды остановки, избранное, список ожидания, коллекции, интересы и названия ваших устройств — для автосинхронизации и автоматического восстановления на новом устройстве.',
      privacyDriveBullet2:
        'HDREZKA НЕ читает, не индексирует и не изменяет никакие другие файлы и папки на вашем Google Drive.',
      privacyDriveBullet3:
        'Данные не передаются третьим лицам, не продаются и не отправляются на серверы разработчика.',
      privacyStorageTitle: '3. Локальное хранение, резервная копия на Android и прямой обмен',
      privacyStorageText:
        'История, настройки и OAuth-токены хранятся локально на вашем компьютере или Android-смартфоне. Обмен идёт напрямую между вашим устройством и официальными API Google.',
      privacyStorageAndroidBackup:
        'На Android приложение автоматически сохраняет резервный файл библиотеки (Documents/HDREZKA/hdrezka-backup.json) и защищённую внутреннюю копию для системного Android Auto Backup, чтобы история, избранное, коллекции и настройки сохранялись при удалении и переустановке APK. В публичный файл Documents/HDREZKA/hdrezka-backup.json НЕ записываются OAuth-токены и пароли.',
      privacyDeleteTitle: '4. Отключение и удаление данных',
      privacyDeleteStep1:
        'На Windows или Android откройте Настройки -> Личный Google Drive -> Отключить, чтобы сразу удалить сохранённые токены с устройства.',
      privacyDeleteStep2:
        'Чтобы удалить облачную копию данных, удалите папку HDREZKA непосредственно на вашем Google Drive.',
      privacyDeleteStep3:
        'Чтобы удалить локальный резервный файл на Android, удалите файл Documents/HDREZKA/hdrezka-backup.json через приложение «Файлы» на устройстве.',
      privacyContactTitle: '5. Контакты разработчика и группа',
      privacyContactText:
        'По любым вопросам о конфиденциальности или сборках пишите разработчику KDG (@KDGOfficial) на почту или в Telegram-группу:',
      privacyDownloadTitle: 'Официальные сборки и исходный код',
      privacyDownloadText:
        'Скачивайте сборки для Windows (.exe) и Android (.apk) только со страницы официальных релизов на GitHub.',
      footerCopy: 'HDREZKA Open-Source Клиент · Windows и Android · автор KDG',
    },
    uk: {
      pageTitleHome: 'HDREZKA — Клієнт для Windows (ПК) та Android',
      pageTitlePrivacy: 'Політика конфіденційності — HDREZKA (Windows та Android)',
      navHome: 'Головна',
      navSections: 'Розділи',
      navShots: 'Скріншоти',
      navChangelog: 'Історія версій',
      navAuthor: 'Про автора',
      navPrivacy: 'Конфіденційність',
      navGithub: 'GitHub',
      navTelegram: 'Telegram',
      winterToggle: 'Зима',
      heroPill: 'Open-Source · Windows та Android',
      heroTitlePrefix: 'Домашній кінотеатр у ',
      heroTitleAccent: 'HDREZKA',
      heroLead:
        'Швидкий неофіційний клієнт HDRezka без браузерної реклами для Windows (ПК) та Android з адаптивним HLS-плеєром, вибором озвучок, розумними дзеркалами та синхронізацією через Google Drive.',
      heroMeta: 'Windows · Android · Sync',
      btnDownload: 'Завантажити останню версію',
      btnPrivacy: 'Політика конфіденційності',
      btnGithub: 'Репозиторій GitHub',
      btnTelegram: 'Група Telegram @HDRezkaPC',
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
      sectionsTitle: 'Розділи та режими застосунку',
      sectionsSubtitle:
        'Продумані розділи для спільного перегляду, відстеження прем’єр, персональних добірок і зручного пошуку.',
      sec1Badge: 'Спільний перегляд · ПК та Android',
      sec1Title: 'Дивимося разом (Watch Together)',
      sec1Desc:
        'Кросплатформні кімнати через Cloud Relay без налаштувань, відкриті лобі, двостороння синхронізація паузи й перемотування, голосовий чат (PTT або відкритий мікрофон) із приглушенням фільму, текстовий чат і керування ведучого.',
      sec2Badge: 'Моя бібліотека',
      sec2Title: 'Бажане та таймер прем’єр',
      sec2Desc:
        'Широкі кінокартки з автоматичним пошуком дати виходу в мережі, живим зворотним відліком до прем’єри, передпереглядом трейлерів і сповіщенням про появу чистого HD.',
      sec3Badge: 'Прем’єри',
      sec3Title: 'Скоро вийде',
      sec3Desc:
        'Окрема категорія очікуваних фільмів і серіалів без дублів, зі швидким запуском трейлера та додаванням до «Бажаного» в один клік.',
      sec4Badge: 'Рекомендації',
      sec4Title: 'Що подивитися',
      sec4Desc:
        'Персональні рекомендації фільмів і серіалів, підібрані за вашими улюбленими жанрами та інтересами.',
      sec5Badge: 'Пошук',
      sec5Title: 'Розумний пошук і трейлери',
      sec5Desc:
        'Миттєві фільтри за типом контенту (фільми, серіали, мультфільми, аніме), пошук трейлерів і знаходження ще не випущених релізів.',
      sec6Badge: 'Резервний режим',
      sec6Title: 'Вбудований кіно-браузер',
      sec6Desc:
        'Темний вбудований браузер із блокуванням рекламних спливаючих вікон і кнопкою «Відкрити в плеєрі» для знайденого фільму.',
      shotsTitle: 'Скріншоти застосунку (ПК та Android)',
      shotsSubtitle: 'Реальні кадри інтерфейсу десктопної та мобільної версій. Натисніть на скріншот для збільшення.',
      shotZoom: 'Збільшити',
      shotClose: 'Закрити',
      shot1Title: 'Windows ПК — Головний екран',
      shot1Desc: 'Стиль Neon Ember Cinema, карусель прем’єр, швидкий пошук і добірки новинок.',
      shot2Title: 'Windows ПК — Налаштування та синхронізація',
      shot2Desc: 'Автосинхронізація ПК ↔ Android, підключення особистого Google Диску та діагностика дзеркал.',
      shot3Title: 'Android — Мобільний інтерфейс',
      shot3Desc: 'Сенсорна стрічка, адаптивні картки фільмів і нижня панель навігації на смартфоні.',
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
      feat7Title: 'Жодної реклами на екрані та у звуці',
      feat7Text:
        'Вирізає рекламні відеовставки, відфільтровує озвучки з рекламою казино та надає пріоритет чистим прямим HLS-потокам (HDRezka, Collaps, Kodik).',
      feat8Title: '6 темних палітр, світла та зимова тема',
      feat8Text:
        'Обирайте з 6 темних палітр (Neon Ember, Nordic, Forest, Ocean, Amethyst, Graphite), світлої теми або анімованої Зимової теми 2027 із гірляндою та снігопадом.',
      feat9Title: 'Гнучкий плеєр і керування вікном',
      feat9Text:
        'Налаштовуване нижнє або верхнє меню плеєра, пресети розміру вікна PiP, вихід із повноекранного режиму за Escape та зручні кнопки вікна.',
      changelogTitle: 'Повна історія версій та змін',
      changelogSubtitle:
        'Усі релізи для Windows та Android у хронологічному порядку з детальним переліком змін.',
      filterAll: 'Усі версії',
      filterDesktop: 'Windows ПК',
      filterAndroid: 'Android APK',
      searchPlaceholder: 'Пошук версії або функції...',
      changelogEmpty: 'За заданим фільтром релізів не знайдено.',
      changelogLoading: 'Завантаження історії релізів...',
      changelogShowAll: 'Показати всі релізи',
      changelogShowLess: 'Згорнути список',
      changelogCountTpl: 'Показано {shown} з {total}',
      badgeDesktop: 'Windows ПК',
      badgeAndroid: 'Android APK',
      badgeStable: 'Stable',
      badgePre: 'Dev / Pre-release',
      releaseLink: 'Реліз на GitHub →',
      authorTitle: 'Про автора та спільнота',
      authorSubtitle: 'Прямий зв’язок із розробником та офіційна група Telegram для новин, оновлень і зворотного зв’язку.',
      authorBadge: 'Перший додаток',
      authorRole: 'Системний та desktop-розробник · AI і Telegram-боти',
      authorFirstApp:
        'HDRezkaPC — це мій перший додаток! Створив його для зручного перегляду фільмів та серіалів на ПК і Android без реклами.',
      authorGithubInfo:
        'Профіль GitHub (@KDGOfficial): 40+ репозиторіїв — C++, Python, TypeScript, Electron, Win32 та AI-проєкти.',
      authorEmailLabel: 'Пошта розробника:',
      authorYoutube: 'YouTube · KanalDobrogoGamera',
      authorTelegram: 'Telegram автора · @kdg_manager',
      authorGithub: 'GitHub · KDGOfficial',
      tgTitle: 'Офіційна група Telegram',
      tgDesc:
        'Вихід нових версій для ПК та Android, статус дзеркал, баг-репорти, ідеї та спілкування з автором і користувачами.',
      tgJoinBtn: 'Перейти в @HDRezkaPC',
      privacyBack: 'На головну',
      privacyTitle: 'Політика конфіденційності — HDREZKA',
      privacyIntro:
        'HDREZKA — неофіційний клієнт із відкритим вихідним кодом для Windows (ПК) та Android. Застосунок працює без серверів розробника, аналітики та збору персональних даних.',
      privacyPlatformsTitle: '1. Охоплені версії (Windows та Android)',
      privacyPlatformsText:
        'Ця політика конфіденційності поширюється як на десктопну версію для Windows (Setup та Portable), так і на мобільний клієнт Android (APK), що розповсюджуються через офіційний репозиторій GitHub.',
      privacyDriveTitle: '2. Доступ до Google Drive (лише за бажанням користувача)',
      privacyDriveIntro:
        'Вхід через Google є повністю необов’язковим. Якщо ви вмикаєте синхронізацію та хмарний резерв через особистий Google Drive на ПК або Android:',
      privacyScopeDriveTitle: 'Мінімальний доступ до файлів',
      privacyScopeDriveDesc:
        'Дозволяє застосунку створити окрему папку HDREZKA на вашому Google Drive і працювати лише зі своїм файлом синхронізації (hdrezka-sync.json).',
      privacyScopeEmailTitle: 'Email акаунту',
      privacyScopeEmailDesc:
        'Використовується лише для відображення підключеної адреси в налаштуваннях синхронізації застосунку.',
      privacyDriveBullet1:
        'У файл синхронізації зберігаються лише історія переглядів, таймкоди зупинки, вибране, список очікування, колекції, інтереси та назви ваших пристроїв — для автосинхронізації та автоматичного відновлення на новому пристрої.',
      privacyDriveBullet2:
        'HDREZKA НЕ читає, не індексує і не змінює жодних інших файлів чи папок на вашому Google Drive.',
      privacyDriveBullet3:
        'Дані не передаються третім особам, не продаються та не надсилаються на сервери розробника.',
      privacyStorageTitle: '3. Локальне зберігання, резервна копія на Android та прямий обмін',
      privacyStorageText:
        'Історія, налаштування та OAuth-токени зберігаються локально на вашому комп’ютері або Android-смартфоні. Обмін відбувається напряму між вашим пристроєм і офіційними API Google.',
      privacyStorageAndroidBackup:
        'На Android застосунок автоматично зберігає резервний файл бібліотеки (Documents/HDREZKA/hdrezka-backup.json) та захищену внутрішню копію для системного Android Auto Backup, щоб історія, вибране, колекції й налаштування зберігалися після видалення та перевстановлення APK. У публічний файл Documents/HDREZKA/hdrezka-backup.json НЕ записуються OAuth-токени та паролі.',
      privacyDeleteTitle: '4. Відключення та видалення даних',
      privacyDeleteStep1:
        'На Windows або Android відкрийте Налаштування -> Особистий Google Drive -> Відключити, щоб одразу видалити збережені токени з пристрою.',
      privacyDeleteStep2:
        'Щоб видалити хмарну копію даних, видаліть папку HDREZKA безпосередньо у вашому Google Drive.',
      privacyDeleteStep3:
        'Щоб видалити локальний резервний файл на Android, видаліть файл Documents/HDREZKA/hdrezka-backup.json через застосунок «Файли» на пристрої.',
      privacyContactTitle: '5. Контакти розробника та група',
      privacyContactText:
        'З будь-яких питань щодо конфіденційності або збірок пишіть розробнику KDG (@KDGOfficial) на пошту або до Telegram-групи:',
      privacyDownloadTitle: 'Офіційні збірки та вихідний код',
      privacyDownloadText:
        'Завантажуйте збірки для Windows (.exe) та Android (.apk) лише зі сторінки офіційних релізів на GitHub.',
      footerCopy: 'HDREZKA Open-Source Клієнт · Windows та Android · автор KDG',
    },
  };

  let currentLang = 'en';
  let allReleases = [];
  let activeFilter = 'all';
  let searchQuery = '';
  let showAllReleases = false;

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

  function t(key) {
    const dict = TRANSLATIONS[currentLang] || TRANSLATIONS.en;
    return Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : key;
  }

  function applyLanguage(lang) {
    currentLang = SUPPORTED.includes(lang) ? lang : 'en';
    const dict = TRANSLATIONS[currentLang];

    document.documentElement.lang = currentLang;

    const page = document.body.getAttribute('data-page');
    document.title = page === 'privacy' ? dict.pageTitlePrivacy : dict.pageTitleHome;

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key && Object.prototype.hasOwnProperty.call(dict, key)) {
        el.textContent = dict[key];
      }
    });

    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key && Object.prototype.hasOwnProperty.call(dict, key)) {
        el.setAttribute('placeholder', dict[key]);
      }
    });

    document.querySelectorAll('[data-lang-btn]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.getAttribute('data-lang-btn') === currentLang));
    });

    try {
      localStorage.setItem(STORAGE_KEY, currentLang);
    } catch (_) {}

    renderChangelog();
  }

  function renderChangelog() {
    const listEl = document.getElementById('changelog-list');
    if (!listEl) return;

    const countEl = document.getElementById('changelog-count');
    const toggleBtn = document.getElementById('changelog-toggle');

    const query = searchQuery.trim().toLowerCase();
    const filtered = allReleases.filter((rel) => {
      if (activeFilter !== 'all' && rel.platform !== activeFilter) return false;
      if (!query) return true;
      const haystack = [rel.tag, rel.version, rel.name, ...(rel.notes || [])]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });

    listEl.textContent = '';

    if (allReleases.length === 0) {
      const msg = document.createElement('p');
      msg.className = 'changelog-count';
      msg.textContent = t('changelogLoading');
      listEl.appendChild(msg);
      if (countEl) countEl.textContent = '';
      if (toggleBtn) toggleBtn.hidden = true;
      return;
    }

    if (filtered.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'changelog-count';
      empty.textContent = t('changelogEmpty');
      listEl.appendChild(empty);
      if (countEl) countEl.textContent = t('changelogCountTpl').replace('{shown}', '0').replace('{total}', String(allReleases.length));
      if (toggleBtn) toggleBtn.hidden = true;
      return;
    }

    const effectiveShowAll = showAllReleases || query.length > 0;
    const visible = effectiveShowAll ? filtered : filtered.slice(0, INITIAL_VISIBLE_RELEASES);

    for (const rel of visible) {
      const card = document.createElement('article');
      card.className = 'release-card';

      const head = document.createElement('div');
      head.className = 'release-head';

      const titleGroup = document.createElement('div');
      titleGroup.className = 'release-title-group';

      const ver = document.createElement('span');
      ver.className = 'release-version';
      ver.textContent = rel.name || rel.tag;
      titleGroup.appendChild(ver);

      const platBadge = document.createElement('span');
      platBadge.className = `release-badge ${rel.platform === 'android' ? 'android' : 'desktop'}`;
      platBadge.textContent = rel.platform === 'android' ? t('badgeAndroid') : t('badgeDesktop');
      titleGroup.appendChild(platBadge);

      const channelBadge = document.createElement('span');
      channelBadge.className = `release-badge ${rel.prerelease ? 'pre' : 'desktop'}`;
      channelBadge.textContent = rel.prerelease ? t('badgePre') : t('badgeStable');
      titleGroup.appendChild(channelBadge);

      const meta = document.createElement('div');
      meta.className = 'release-meta';

      if (rel.date) {
        const dateEl = document.createElement('time');
        dateEl.setAttribute('datetime', rel.date);
        dateEl.textContent = rel.date;
        meta.appendChild(dateEl);
      }

      if (rel.url) {
        const link = document.createElement('a');
        link.href = rel.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = t('releaseLink');
        meta.appendChild(link);
      }

      head.appendChild(titleGroup);
      head.appendChild(meta);
      card.appendChild(head);

      const notes = Array.isArray(rel.notes) ? rel.notes : [];
      if (notes.length > 0) {
        const ul = document.createElement('ul');
        ul.className = 'release-notes';
        for (const line of notes) {
          const li = document.createElement('li');
          li.textContent = line;
          ul.appendChild(li);
        }
        card.appendChild(ul);
      }

      listEl.appendChild(card);
    }

    if (countEl) {
      countEl.textContent = t('changelogCountTpl')
        .replace('{shown}', String(visible.length))
        .replace('{total}', String(filtered.length));
    }

    if (toggleBtn) {
      const hasMore = filtered.length > INITIAL_VISIBLE_RELEASES && query.length === 0;
      toggleBtn.hidden = !hasMore;
      if (hasMore) {
        toggleBtn.textContent = showAllReleases
          ? t('changelogShowLess')
          : `${t('changelogShowAll')} (${filtered.length})`;
      }
    }
  }

  function mergeLiveReleases(liveItems) {
    if (!Array.isArray(liveItems) || liveItems.length === 0) return;
    const existingTags = new Set(allReleases.map((r) => r.tag));
    const additions = [];
    for (const r of liveItems) {
      if (!r || r.draft || !r.tag_name || existingTags.has(r.tag_name)) continue;
      const tag = r.tag_name;
      const rawLines = String(r.body || '')
        .split(/\r?\n/)
        .map((s) => s.replace(/^\s*[-*•]\s+/, '').replace(/[*_`]/g, '').trim())
        .filter((s) => s.length >= 4 && !/^sha256|^https?:\/\//i.test(s))
        .slice(0, 6);
      additions.push({
        tag,
        version: tag.replace(/^(android-)?v/i, ''),
        platform: tag.startsWith('android-') ? 'android' : 'desktop',
        name: (r.name || tag).trim(),
        date: (r.published_at || r.created_at || '').slice(0, 10),
        prerelease: Boolean(r.prerelease),
        url: r.html_url,
        notes: rawLines.length > 0 ? rawLines : [(r.name || tag).trim()],
      });
    }
    if (additions.length > 0) {
      allReleases = [...additions, ...allReleases];
      renderChangelog();
    }
  }

  async function initChangelog() {
    const listEl = document.getElementById('changelog-list');
    if (!listEl) return;

    document.querySelectorAll('[data-filter-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeFilter = btn.getAttribute('data-filter-btn') || 'all';
        document.querySelectorAll('[data-filter-btn]').forEach((b) => {
          b.setAttribute('aria-pressed', String(b === btn));
        });
        renderChangelog();
      });
    });

    const searchInput = document.getElementById('changelog-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        searchQuery = e.target.value || '';
        renderChangelog();
      });
    }

    const toggleBtn = document.getElementById('changelog-toggle');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        showAllReleases = !showAllReleases;
        renderChangelog();
      });
    }

    try {
      const res = await fetch('./releases.json', { cache: 'no-cache' });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.releases)) {
          allReleases = data.releases;
          renderChangelog();
        }
      }
    } catch (_) {}

    // Best-effort live check for newer releases not yet synced in releases.json
    try {
      const res = await fetch(GITHUB_RELEASES_API, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (res.ok) {
        const live = await res.json();
        mergeLiveReleases(live);
      }
    } catch (_) {}
  }

  function initLightbox() {
    const dialog = document.getElementById('screenshot-lightbox');
    if (!dialog) return;
    const imgEl = document.getElementById('lightbox-img');
    const titleEl = document.getElementById('lightbox-title');
    const closeBtn = document.getElementById('lightbox-close');

    document.querySelectorAll('.shot-trigger').forEach((trigger) => {
      trigger.addEventListener('click', () => {
        const src = trigger.getAttribute('data-shot-src');
        const titleKey = trigger.getAttribute('data-shot-title-key');
        const img = trigger.querySelector('img');
        if (imgEl && src) {
          imgEl.src = src;
          imgEl.alt = img ? img.alt : '';
        }
        if (titleEl && titleKey) {
          titleEl.textContent = t(titleKey);
        }
        dialog.showModal();
      });
    });

    if (closeBtn) {
      closeBtn.addEventListener('click', () => dialog.close());
    }

    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });
  }

  function initWinterTheme() {
    const GARLAND_COLORS = [
      { fill: '#FF124F', glow: 'rgba(255, 18, 79, 0.85)' },
      { fill: '#FFB830', glow: 'rgba(255, 184, 48, 0.85)' },
      { fill: '#38BDF8', glow: 'rgba(56, 189, 248, 0.85)' },
      { fill: '#FF7A00', glow: 'rgba(255, 122, 0, 0.85)' },
      { fill: '#34D399', glow: 'rgba(52, 211, 153, 0.85)' },
      { fill: '#F472B6', glow: 'rgba(244, 114, 182, 0.85)' },
    ];

    let rafId = 0;
    let resizeHandler = null;
    let snowCanvas = null;
    let garlandEl = null;

    function isSeasonalWinter() {
      const m = new Date().getMonth();
      return m === 11 || m === 0 || m === 1;
    }

    function readWinterState() {
      try {
        const stored = localStorage.getItem(WINTER_STORAGE_KEY);
        if (stored === 'on') return true;
        if (stored === 'off') return false;
      } catch (_) {}
      return isSeasonalWinter();
    }

    function ensureGarland() {
      if (garlandEl) return;
      const svgNS = 'http://www.w3.org/2000/svg';
      const wrap = document.createElement('div');
      wrap.className = 'winter-garland';
      wrap.setAttribute('aria-hidden', 'true');

      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', '0 0 1200 44');
      svg.setAttribute('preserveAspectRatio', 'none');

      const cord = document.createElementNS(svgNS, 'path');
      cord.setAttribute(
        'd',
        'M 0 4 Q 150 40 300 4 Q 450 40 600 4 Q 750 40 900 4 Q 1050 40 1200 4'
      );
      cord.setAttribute('fill', 'none');
      cord.setAttribute('stroke', 'rgba(30, 41, 59, 0.9)');
      cord.setAttribute('stroke-width', '2.2');
      svg.appendChild(cord);

      const count = 24;
      const width = 1200;
      const swagWidth = width / 4;
      for (let i = 0; i < count; i++) {
        const x = ((i + 0.5) / count) * width;
        const localX = (x % swagWidth) / swagWidth;
        const sag = 4 * localX * (1 - localX) * 18;
        const y = 4 + sag;
        const palette = GARLAND_COLORS[i % GARLAND_COLORS.length];
        const delay = ((i * 0.37) % 3.2).toFixed(2);
        const duration = (2.8 + (i % 4) * 0.45).toFixed(2);

        const g = document.createElementNS(svgNS, 'g');
        g.setAttribute('transform', `translate(${x.toFixed(1)}, ${y.toFixed(1)})`);

        const cap = document.createElementNS(svgNS, 'rect');
        cap.setAttribute('x', '-2.5');
        cap.setAttribute('y', '-1');
        cap.setAttribute('width', '5');
        cap.setAttribute('height', '4');
        cap.setAttribute('rx', '1');
        cap.setAttribute('fill', '#1e293b');
        g.appendChild(cap);

        const halo = document.createElementNS(svgNS, 'circle');
        halo.setAttribute('cx', '0');
        halo.setAttribute('cy', '9.5');
        halo.setAttribute('r', '10');
        halo.setAttribute('fill', palette.glow);
        halo.setAttribute('class', 'winter-bulb-halo');
        halo.style.animationDelay = `${delay}s`;
        halo.style.animationDuration = `${duration}s`;
        g.appendChild(halo);

        const core = document.createElementNS(svgNS, 'circle');
        core.setAttribute('cx', '0');
        core.setAttribute('cy', '9.5');
        core.setAttribute('r', '4.2');
        core.setAttribute('fill', palette.fill);
        core.setAttribute('class', 'winter-bulb-core');
        core.style.animationDelay = `${delay}s`;
        core.style.animationDuration = `${duration}s`;
        g.appendChild(core);

        svg.appendChild(g);
      }

      wrap.appendChild(svg);
      document.body.appendChild(wrap);
      garlandEl = wrap;
    }

    function stopSnow() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (resizeHandler) {
        window.removeEventListener('resize', resizeHandler);
        resizeHandler = null;
      }
      if (snowCanvas) {
        snowCanvas.remove();
        snowCanvas = null;
      }
    }

    function startSnow() {
      if (snowCanvas) return;
      const canvas = document.createElement('canvas');
      canvas.className = 'winter-snow-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      document.body.appendChild(canvas);
      snowCanvas = canvas;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const prefersReduced =
        window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      let width = window.innerWidth;
      let height = window.innerHeight;
      let dpr = Math.min(window.devicePixelRatio || 1, 2);

      const resize = () => {
        width = window.innerWidth;
        height = window.innerHeight;
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      };
      resize();
      resizeHandler = resize;
      window.addEventListener('resize', resizeHandler);

      const count = width < 640 ? 28 : width < 1200 ? 44 : 60;
      const flakes = Array.from({ length: count }, (_, idx) => {
        const layer = idx % 3;
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          r: layer === 0 ? 1.2 + Math.random() * 1.2 : layer === 1 ? 1.9 + Math.random() * 1.5 : 2.6 + Math.random() * 1.8,
          vy: layer === 0 ? 0.25 + Math.random() * 0.3 : layer === 1 ? 0.5 + Math.random() * 0.45 : 0.8 + Math.random() * 0.6,
          vx: (Math.random() - 0.5) * 0.32,
          o: layer === 0 ? 0.22 + Math.random() * 0.18 : layer === 1 ? 0.36 + Math.random() * 0.22 : 0.5 + Math.random() * 0.28,
          phase: Math.random() * Math.PI * 2,
          phaseSpeed: 0.008 + Math.random() * 0.014,
          tint: Math.random() > 0.82 ? 'rgba(186, 230, 253,' : 'rgba(255, 255, 255,',
        };
      });

      const drawFrame = (animate) => {
        ctx.clearRect(0, 0, width, height);
        for (let i = 0; i < flakes.length; i++) {
          const f = flakes[i];
          if (animate) {
            f.phase += f.phaseSpeed;
            f.y += f.vy;
            f.x += f.vx + Math.sin(f.phase) * 0.38;
            if (f.y - f.r > height) {
              f.y = -f.r * 2;
              f.x = Math.random() * width;
            }
            if (f.x > width + f.r * 2) f.x = -f.r * 2;
            else if (f.x < -f.r * 2) f.x = width + f.r * 2;
          }
          ctx.fillStyle = `${f.tint} ${f.o.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ctx.fill();
        }
      };

      if (prefersReduced) {
        drawFrame(false);
        return;
      }

      let lastTs = 0;
      const loop = (ts) => {
        if (!document.hidden && ts - lastTs >= 16) {
          lastTs = ts;
          drawFrame(true);
        }
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
    }

    function applyWinterState(active) {
      document.documentElement.dataset.winter = active ? 'true' : 'false';
      document.querySelectorAll('[data-winter-toggle]').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(active));
      });
      if (active) {
        ensureGarland();
        startSnow();
      } else {
        stopSnow();
      }
    }

    let isWinter = readWinterState();
    applyWinterState(isWinter);

    document.querySelectorAll('[data-winter-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        isWinter = !isWinter;
        try {
          localStorage.setItem(WINTER_STORAGE_KEY, isWinter ? 'on' : 'off');
        } catch (_) {}
        applyWinterState(isWinter);
      });
    });

    window.addEventListener('storage', (e) => {
      if (e.key === WINTER_STORAGE_KEY) {
        isWinter = readWinterState();
        applyWinterState(isWinter);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    currentLang = detectLanguage();
    applyLanguage(currentLang);
    initWinterTheme();

    document.querySelectorAll('[data-lang-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextLang = btn.getAttribute('data-lang-btn');
        if (nextLang) applyLanguage(nextLang);
      });
    });

    initLightbox();
    initChangelog();
  });
})();
