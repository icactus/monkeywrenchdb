<?php
$requestHost = strtolower((string) ($_SERVER['HTTP_HOST'] ?? ''));
if ($requestHost === 'www.monkeywrenchdb.org') {
    $requestUri = $_SERVER['REQUEST_URI'] ?? '/';
    header('Location: https://monkeywrenchdb.org' . $requestUri, true, 301);
    exit;
}

if (file_exists(__DIR__ . '/session_config.php')) {
    require_once __DIR__ . '/session_config.php';
} else {
    session_start();
}

require_once is_file(__DIR__ . '/../phpfiles/piece_landing_helpers.php')
    ? __DIR__ . '/../phpfiles/piece_landing_helpers.php'
    : __DIR__ . '/phpfiles/piece_landing_helpers.php';
$siteName = 'Monkey Wrench Database';
$siteUrl = mwGetBaseUrl() . '/';
$homeMetaDescription = 'Free sheet music synced with YouTube performances. Follow scores and instrumental parts, jump to any measure, and compare recordings as you practice.';
$pageTitle = isset($pageTitle) && is_string($pageTitle) && $pageTitle !== ''
    ? $pageTitle
    : $siteName . ' | Sheet Music Synced with YouTube';
$metaDescription = isset($metaDescription) && is_string($metaDescription) && $metaDescription !== ''
    ? $metaDescription
    : $homeMetaDescription;
$canonicalUrl = isset($canonicalUrl) && is_string($canonicalUrl) && $canonicalUrl !== '' ? $canonicalUrl : $siteUrl;
$baseHref = isset($baseHref) && is_string($baseHref) && $baseHref !== '' ? $baseHref : null;
$seoLandingConfigJson = isset($seoLandingConfig)
    ? json_encode($seoLandingConfig, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_HEX_AMP)
    : 'null';
$isSeoLandingEntry = isset($seoLandingConfig) && is_array($seoLandingConfig);
$hasInitialRecordingTarget = $isSeoLandingEntry
    || (isset($_GET['metricArrId']) && (isset($_GET['recordingId']) || isset($_GET['preview'])));
$bodyClasses = [];
if ($isSeoLandingEntry) {
    $bodyClasses[] = 'seo-landing-entry';
}
if ($hasInitialRecordingTarget) {
    $bodyClasses[] = 'initial-recording-target';
}
if (!empty($mwPreviewEditorMode)) {
    $bodyClasses[] = 'preview-editor-mode';
}
?>
<!DOCTYPE HTML>
<html lang="en">

<head>
    <?php if ($baseHref): ?>
        <base href="<?= htmlspecialchars($baseHref, ENT_QUOTES, 'UTF-8') ?>">
    <?php endif; ?>
    <!-- PostHog -->
    <script>
        (function () {
            const noTrackKey = 'mw_no_track';

            function getNoTrackEnabled() {
                try {
                    return localStorage.getItem(noTrackKey) === '1';
                } catch (e) {
                    return false;
                }
            }

            function setNoTrackEnabled(enabled) {
                try {
                    if (enabled) {
                        localStorage.setItem(noTrackKey, '1');
                    } else {
                        localStorage.removeItem(noTrackKey);
                    }
                } catch (e) { }
            }

            try {
                const params = new URLSearchParams(window.location.search);
                if (params.get('no_track') === '1') {
                    setNoTrackEnabled(true);
                } else if (params.get('no_track') === '0') {
                    setNoTrackEnabled(false);
                }
            } catch (e) { }

            window.monkeywrenchNoTrack = {
                isEnabled: getNoTrackEnabled,
                setEnabled: function (enabled) {
                    setNoTrackEnabled(!!enabled);
                    window.location.reload();
                }
            };

            if (getNoTrackEnabled()) {
                console.log('PostHog disabled via local no-track flag.');
                return;
            }

            !function (t, e) { var o, n, p, r; e.__SV || (window.posthog = e, e._i = [], e.init = function (i, s, a) { function g(t, e) { var o = e.split("."); 2 == o.length && (t = t[o[0]], e = o[1]), t[e] = function () { t.push([e].concat(Array.prototype.slice.call(arguments, 0))) } } (p = t.createElement("script")).type = "text/javascript", p.async = !0, p.src = s.api_host + "/static/array.js", (r = t.getElementsByTagName("script")[0]).parentNode.insertBefore(p, r); var u = e; for (void 0 !== a ? u = e[a] = [] : a = "posthog", u.people = u.people || [], u.toString = function (t) { var e = "posthog"; return "posthog" !== a && (e += "." + a), t || (e += " (stub)"), e }, u.people.toString = function () { return u.toString(1) + ".people (stub)" }, o = "capture identify alias people.set people.set_once set_config register register_once unregister opt_out_capturing has_opted_out_capturing opt_in_capturing reset isFeatureEnabled onFeatureFlags getFeatureFlag getFeatureFlagPayload reloadFeatureFlags group updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures getActiveMatchingSurveys getSurveys getNextSurveyStep onSessionId".split(" "), n = 0; n < o.length; n++)g(u, o[n]); e._i.push([i, s, a]) }, e.__SV = 1) }(document, window.posthog || []);
            posthog.init('phc_2Ts5Lx322dlrKpUKGMD14Swujuo0aWc7zR5UAumxzQa', {
                api_host: '/ingest',
                person_profiles: 'identified_only',
                disable_session_recording: true,
                disable_surveys: true
            });
        })();
    </script>
    <!-- Google tag (gtag.js) -->
    <script async src="https://www.googletagmanager.com/gtag/js?id=G-YG4R4TFWVX"></script>
    <script>
        window.dataLayer = window.dataLayer || [];

        function gtag() {
            dataLayer.push(arguments);
        }
        gtag('js', new Date());

        gtag('config', 'G-YG4R4TFWVX');
    </script>
    <meta charset="utf-8">
    <meta name="viewport"
        content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="theme-color" content="#000000" />
    <link rel="manifest" href="/manifest.json" />
    <link rel="apple-touch-icon" href="/assets/img/pwa-icon-192-v3.png" />
    <link rel="stylesheet" href="assets/css/fonts.css?v=35" />
    <link rel="stylesheet" href="assets/css/site-shell.css?v=1" />
    <link rel="stylesheet" type="text/css" href="assets/css/stripped-synpdf-styles.css?v=292" />
    <link rel="stylesheet" href="assets/css/homepage.css?v=27" />
    <link rel="stylesheet" href="assets/css/player-pane.css?v=5" />
    <?php if (!empty($mwPreviewEditorMode)): ?>
    <style>
        /* Preview editor is desktop-only (>=768px): keep the sidebar scrollable on
           desktop/tablet and display an explicit notice on phone viewports. */
        .preview-editor-mobile-notice {
            display: none;
        }
        @media (min-width: 768px) {
            sidecontentbar {
                box-sizing: border-box;
                height: calc(100vh - 200px);
                height: calc(100dvh - 200px);
                overflow-y: auto;
                padding-bottom: 2.5em;
            }
            .quickfix-list {
                max-height: 320px;
            }
        }
        @media (max-width: 767px) {
            body.preview-editor-mode .preview-editor-mobile-notice {
                display: block;
                padding: 8px 12px;
                background: #fff3cd;
                color: #664d03;
                border-bottom: 1px solid #ffecb5;
                font: 500 13px/1.4 'IBM Plex Sans', system-ui, sans-serif;
                text-align: center;
            }
            html.inverted body.preview-editor-mode .preview-editor-mobile-notice {
                background: #332701;
                color: #ffda6a;
                border-bottom-color: #664d03;
            }
            body.preview-editor-mode sidecontentbar {
                display: none !important;
            }
        }
    </style>
    <?php endif; ?>
    <link rel="stylesheet" href="assets/css/request-notifications.css?v=2" />
    <link rel="stylesheet" href="assets/css/leaderboard.css?v=1" />
    <link rel="icon" type="image/png" sizes="32x32" href="assets/img/favicon-32x32.png">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:ital,wght@0,100..700;1,100..700&display=swap"
        rel="stylesheet">
    <script src="jquery.min.js"></script>
    <script>
        window.loggedInUserId = <?php echo isset($_SESSION['user_id']) ? (int) $_SESSION['user_id'] : 'null'; ?>;
        window.mwCsrfToken = <?php echo isset($_SESSION['user_id']) ? json_encode((string) ($_SESSION['csrf_token'] ?? '')) : '""'; ?>;
        window.seoLandingConfig = <?php echo $seoLandingConfigJson ?: 'null'; ?>;
    </script>
    <title><?= htmlspecialchars($pageTitle, ENT_QUOTES, 'UTF-8') ?></title>
    <meta name="description" content="<?= htmlspecialchars($metaDescription, ENT_QUOTES, 'UTF-8') ?>">
    <meta name="application-name" content="<?= htmlspecialchars($siteName, ENT_QUOTES, 'UTF-8') ?>">
    <?php if ($canonicalUrl): ?>
        <link rel="canonical" href="<?= htmlspecialchars($canonicalUrl, ENT_QUOTES, 'UTF-8') ?>">
        <meta property="og:url" content="<?= htmlspecialchars($canonicalUrl, ENT_QUOTES, 'UTF-8') ?>">
    <?php endif; ?>
    <meta property="og:title" content="<?= htmlspecialchars($pageTitle, ENT_QUOTES, 'UTF-8') ?>">
    <meta property="og:description" content="<?= htmlspecialchars($metaDescription, ENT_QUOTES, 'UTF-8') ?>">
    <meta property="og:site_name" content="<?= htmlspecialchars($siteName, ENT_QUOTES, 'UTF-8') ?>">
    <meta property="og:type" content="website">
    <meta property="og:image" content="<?= htmlspecialchars($siteUrl . 'assets/img/pwa-icon-512-v3.png', ENT_QUOTES, 'UTF-8') ?>">
    <meta property="og:image:width" content="512">
    <meta property="og:image:height" content="512">
    <meta property="og:image:alt" content="Monkey Wrench Database logo">
    <meta name="twitter:card" content="summary">
    <?php if (!$isSeoLandingEntry): ?>
        <script type="application/ld+json"><?= json_encode([
            '@context' => 'https://schema.org',
            '@type' => 'WebSite',
            '@id' => $siteUrl . '#website',
            'url' => $siteUrl,
            'name' => $siteName,
            'alternateName' => 'MonkeyWrenchDB',
            'description' => $homeMetaDescription,
            'inLanguage' => 'en',
        ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>
    <?php endif; ?>
    <!-- Load dark mode preference early to prevent flash -->
    <script>
        try {
            if (localStorage.getItem('darkMode') === '1') {
                document.documentElement.classList.add('inverted');
            }
        } catch (e) { }
    </script>
    <style>
        /* Keep the homepage player's controls visible and interactive when idle. */
        #notation > #control-buttons-row.toolbar-hidden {
            opacity: 1;
            pointer-events: auto;
        }

        /* Give the homepage's two-page player a separate controls row. The
           scroller's remaining height is what fit-to-height uses for the PDF. */
        #notation:has(> #notation-scroll.two-up) > #control-buttons-row {
            position: static;
            transform: none !important; /* Override JS floating-toolbar centering. */
            align-self: center;
            flex: 0 0 auto;
            order: 1;
            margin: 6px auto 8px;
        }

        body.seo-landing-entry:not(.recording-loaded) #notation-scroll > .tabs {
            display: none;
        }
    </style>
</head>

<body<?= $bodyClasses ? ' class="' . htmlspecialchars(implode(' ', $bodyClasses), ENT_QUOTES, 'UTF-8') . '"' : '' ?>>
    <aside id="study-construction-notice" class="study-construction-notice" data-notice-id="requests-2026-10-16" aria-label="Site news">
        <div class="study-news-content" data-nosnippet>
            <p><strong>New:</strong> Request a piece, part, or recording in <a href="requests.php">My Requests</a>.</p>
            <button type="button" id="study-construction-dismiss" class="study-construction-dismiss" aria-label="Dismiss news announcement">×</button>
        </div>
    </aside>
    <?php if (!empty($mwPreviewEditorMode)): ?>
    <div id="preview-editor-mobile-notice" class="preview-editor-mobile-notice" role="status">
        Preview editor is designed for desktop screens. Open this link on a wider screen to edit timings or save changes.
    </div>
    <?php endif; ?>
    <!-- <sidebar></sidebar> -->
    <section1>
        <div id="header">
            <audio id="aud" controls="controls">Your browser does not support the audio element.</audio>
            <video id="vid" controls="controls">Your browser does not support the video element.</video>
            <div id="logo-bar-wrapper">
                <a href="/" id="logo-link">
                    <img id="monkey-logo" src="assets/img/monkeywrench-monkey100x100.png"></img>
                </a>
                <div id="header-content-column">
                    <div id="logo-bar">
                        <div id="monkeywrench-logo-text">
                            <a href="/">
                                <h2>MONKEY WRENCH DATABASE</h2>
                                <h3 id="logotext-line2">sheet music synced with youtube</h3>
                            </a>
                        </div>
                    </div>
                    <?php require __DIR__ . '/site-navigation.php'; ?>
                </div>
            </div>

            <div id="vidyub">
            </div>
        </div>
    </section1>

    <dialog id="score-settings" aria-labelledby="score-settings-title" closedby="any" data-nosnippet>
        <form method="dialog" class="modal-header">
            <h3 id="score-settings-title">Settings</h3>
            <button class="modal-close" aria-label="Close settings">&times;</button>
        </form>
        <div class="modal-content">
            <fieldset id="system-alignment" aria-describedby="score-alignment-help">
                <legend>Align systems</legend>
                <div>
                    <label><input type="radio" name="system-alignment" value="top" checked> Top</label>
                    <label><input type="radio" name="system-alignment" value="middle"> Middle</label>
                    <label><input type="radio" name="system-alignment" value="bottom"> Bottom</label>
                </div>
                <p id="score-alignment-help">Choose which part stays in view when a system is taller than the score window.</p>
            </fieldset>
            <label>
                <input type="checkbox" id="hide-shader-playing">
                Hide the shader during playback
            </label>
        </div>
    </dialog>

    <!-- History Modal Backdrop -->
    <div id="history-backdrop" class="modal-backdrop"></div>
    <!-- History Modal -->
    <div id="history-modal" class="history-modal" data-nosnippet>
        <div class="history-header">
            <h3>
                <svg class="modal-header-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <circle cx="12" cy="12" r="10"></circle>
                    <polyline points="12 6 12 12 16 14"></polyline>
                </svg>
                Recent History
            </h3>
            <button class="history-close" onclick="toggleHistoryMenu()" aria-label="Close history">&times;</button>
        </div>
        <ul id="history-list" class="history-list"></ul>
        <button onclick="clearHistory()" class="history-clear-btn">Clear All History</button>
    </div>

    <!-- Favorites Modal Backdrop -->
    <div id="favorites-backdrop" class="modal-backdrop"></div>
    <!-- Favorites Modal -->
    <div id="favorites-modal" class="favorites-modal" data-nosnippet>
        <div class="favorites-header">
            <h3>
                <svg class="modal-header-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <polygon
                        points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2">
                    </polygon>
                </svg>
                Favorites
            </h3>
            <button class="favorites-close" onclick="toggleFavoritesMenu()"
                aria-label="Close favorites">&times;</button>
        </div>
        <ul id="favorites-list" class="favorites-list"></ul>
    </div>
    <div id="sync">
        <div id="mbar">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" width="24px" height="24px">
                <path d="M3,6H21V8H3V6M3,11H21V13H3V11M3,16H21V18H3V16Z" />
            </svg>
        </div>
        <form id="menu">
            <label class="mnrm" id="lp"><span>full screen:</span> <input id="fscr" type="checkbox" /></label>
            <label class="mnrm" id="l3"><span>speed ctrl:</span> <input id="spdctl" type="checkbox" /></label>
            <!-- <label class="mnrm" id="lo"><span>annotate:</span> <input id="annot" type="checkbox" /></label> -->
            <label class="mnrm" id="l7"><span>hide player:</span> <input id="noplyr" type="checkbox" /></label>
            <label class="mnrm" id="ld"><span>hide dashes:</span> <input id="nodash" type="checkbox" /></label>
            <label class="mnrm" id="ln"><span>count in:</span> <input id="cntin" type="checkbox" /></label>
            <label class="mnrm" id="lu"><span>page number:</span> <input type="number" step="1" min="1"
                    id="pagenum"></input></label>
            <label class="mnrm" id="helpm">help</label>
        </form>
        <div id="sync_out">
            <div id="sync_info"></div>
            <label><span><button id="reset">Backspace</button></span> one measure</label>
        </div>
    </div>
    <input id="knop" type="button" value="play">

    </section1>
    <section2>
        <div id="loadingMessage2">
        </div>
        <div class="notation" id="notation"><!--width needed for editmode pixel mapping -->
            <pre id="yubload" class="dlog">Youtube player loading, please wait ...</pre>
            <div id="notation-scroll" tabindex="-1">
                <?php require is_file(__DIR__ . '/../phpfiles/homepage.php')
                    ? __DIR__ . '/../phpfiles/homepage.php'
                    : __DIR__ . '/phpfiles/homepage.php'; ?>
            </div>
        </div>

        <sidecontentbar>
            <div id="sidecontent" data-nosnippet>
                <div id="composer-toggle-wrapper">
                    <div id="composer-piece-name"></div>
                    <button class="mobile-only mobile-drawer-close" onclick="toggleMobileDrawer()"
                        aria-label="Close">&times;</button>

                </div>
                <div id="first-controls">
                    <div id="speed-part-row">
                        <!--                        <div id="highlight-control">
                                <label for="favcolor"><p><b>Highlight</b></p></label>
                                <input type="color" id="favcolor" name="favcolor" value="#00d4ff">
                                <button id="reset-button">
                                    <svg xmlns="http://www.w3.org/2000/svg" height="16" width="16" viewBox="0 0 512 512">-->
                        <!--!Font Awesome Free 6.5.1 by @fontawesome - https://fontawesome.com License - https://fontawesome.com/license/free Copyright 2023 Fonticons, Inc.-->
                        <!--                            <path d="M212.3 224.3H12c-6.6 0-12-5.4-12-12V12C0 5.4 5.4 0 12 0h48c6.6 0 12 5.4 12 12v78.1C117.8 39.3 184.3 7.5 258.2 8c136.9 1 246.4 111.6 246.2 248.5C504 393.3 393.1 504 256.3 504c-64.1 0-122.5-24.3-166.5-64.2-5.1-4.6-5.3-12.6-.5-17.4l34-34c4.5-4.5 11.7-4.7 16.4-.5C170.8 415.3 211.6 432 256.3 432c97.3 0 176-78.7 176-176 0-97.3-78.7-176-176-176-58.5 0-110.3 28.5-142.3 72.3h98.3c6.6 0 12 5.4 12 12v48c0 6.6-5.4 12-12 12z"/>
                                    </svg>
                                </button>
                            </div>-->
                        <div id="change-part-wrapper">
                            <h3>Change Part</h3>
                            <select id="instruments-dropdown">
                                <option value="" disabled hidden selected>Change Part</option>
                            </select>
                        </div>
                    </div>
                </div>
                <div class="change-recording-wrapper">
                    <h3>Change Recording</h3>
                    <select id="recordings-dropdown">
                        <option value="" disabled hidden selected>Change Recording</option>
                    </select>
                </div>
                <nav id="movements-section" class="movements-section" aria-labelledby="movements-heading" hidden>
                    <h3 id="movements-heading">Movements</h3>
                    <ul id="movements-list" class="movements-list"></ul>
                </nav>
                <div class="mobile-only">
                    <div class="mobile-controls-divider"></div>
                    <button id="share-btn-mobile">Share Link</button>
                </div>
            </div>
        </sidecontentbar>
    </section2>
    <section3>
        <div id="wait" class="dlog"></div>
        <div id="loadmsg" class="dlog"></div>

        <div id="countin" class="dlog"></div>
        <div id="saveDlg">
            <div id="div1"></div>
            <div id="div4"></div><!--no space between inline-block elements! because it is rendered!!!
            -->
            <div id="div2">
                <pre></pre>
            </div>
            <div id="div3">
                <button id="saveok">Close</button><button id="save">Save</button>
                <span>When the save button gives a (false) security error, select and save all text above as .js
                    file.</span>
            </div>
        </div>
        <div id="saveDiv" style="display:none;"></div>
        <div id="render" class="dlog" style="left:5%; padding:0.5em;"></div>
        <div id="noklik"></div>
        <?php require __DIR__ . '/site-information.php'; ?>
    </section3>

    <!-- Notification Element -->
    <div id="notification" role="status" aria-live="polite" aria-atomic="true">
        Link copied to clipboard!
    </div>
    <button id="darkmode-fab" aria-label="Toggle dark mode" title="Toggle dark mode">
        <svg class="darkmode-icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
        </svg>
        <svg class="darkmode-icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="5" />
            <line x1="12" y1="1" x2="12" y2="3" />
            <line x1="12" y1="21" x2="12" y2="23" />
            <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
            <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
            <line x1="1" y1="12" x2="3" y2="12" />
            <line x1="21" y1="12" x2="23" y2="12" />
            <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
            <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
        </svg>
    </button>
    <script src="js/history-manager.js?v=7"></script>
    <script src="js/favorites-manager.js?v=4"></script>
    <script src="js/contact-email.js?v=2" defer></script>
    <script src="js/part-jumps.js?v=12"></script>
    <script src="js/system-alignment.js?v=2"></script>
    <script src="stripped-synpdf.js?v=377"></script>
    <script src="js/library-data.js?v=2"></script>
    <script src="stripped-synpdf-extras.js?v=305"></script>
    <script src="js/player-page-scroll.js?v=1"></script>
    <script src="js/homepage.js?v=33"></script>
    <script src="js/player-pane.js?v=5"></script>
    <script>
        // Dark Mode: mobile menu toggle + desktop floating button, persisted in localStorage
        window.setDarkMode = function (isDark) {
            document.documentElement.classList.toggle('inverted', isDark);
            $('html').toggleClass('inverted', isDark);
            $('#invert-check-menu-mobile').prop('checked', isDark);
            const logo = document.getElementById('monkey-logo');
            if (logo) {
                logo.src = isDark ? 'assets/img/monkeydark.png' : 'assets/img/monkeywrench-monkey100x100.png';
            }
            try {
                localStorage.setItem('darkMode', isDark ? '1' : '0');
            } catch (e) { }
        };
        $(function () {
            const settings = document.getElementById('score-settings');
            document.querySelectorAll('[data-score-settings]').forEach(link => {
                link.addEventListener('click', event => {
                    event.preventDefault();
                    if (link.closest('#mobile-header-menu')) {
                        toggleMobileHeaderMenu();
                        document.getElementById('mobile-header-burger').focus();
                    } else if (link.closest('#user-dropdown-menu')) {
                        closeUserDropdown();
                        document.querySelector('.nav-user-trigger').focus();
                    }
                    settings.showModal();
                });
            });
            const accountPanel = new URLSearchParams(window.location.search).get('account');
            if (accountPanel === 'settings') settings.showModal();
            else if (accountPanel === 'history') toggleHistoryMenu();
            else if (accountPanel === 'favorites') toggleFavoritesMenu();
            else if (accountPanel === 'live-edit' && typeof loadLiveEdit === 'function') loadLiveEdit();
            const isDark = $('html').hasClass('inverted');
            window.setDarkMode(isDark);
            $('#invert-check-menu-mobile').off('change.darkmode').on('change.darkmode', function () {
                window.setDarkMode($(this).is(':checked'));
            });
            $('#darkmode-fab').off('click.darkmode').on('click.darkmode', function () {
                window.setDarkMode(!document.documentElement.classList.contains('inverted'));
            });
        });

        // Register Service Worker for PWA with auto-update
        if ('serviceWorker' in navigator) {
            window.addEventListener('load', () => {
                navigator.serviceWorker.register('/sw.js')
                    .then(reg => {
                        console.log('[PWA] Service worker registered');

                        // Check for SW updates periodically while the tab is visible (skip immediate check to avoid loop)
                        const SW_UPDATE_INTERVAL_MS = 15 * 60 * 1000;
                        let lastSwUpdateCheck = Date.now();
                        const maybeCheckSwUpdate = () => {
                            if (document.hidden) return;
                            const now = Date.now();
                            if (now - lastSwUpdateCheck < SW_UPDATE_INTERVAL_MS) return;
                            lastSwUpdateCheck = now;
                            reg.update().catch(() => {});
                        };
                        setInterval(maybeCheckSwUpdate, SW_UPDATE_INTERVAL_MS);
                        document.addEventListener('visibilitychange', maybeCheckSwUpdate);

                        // When a new service worker is found, reload to get fresh content
                        // Use sessionStorage to prevent infinite reload loops
                        reg.addEventListener('updatefound', () => {
                            const newWorker = reg.installing;
                            // Only reload if we're replacing an existing active worker
                            // AND we haven't already reloaded this session
                            if (navigator.serviceWorker.controller && !sessionStorage.getItem('sw_reloaded')) {
                                newWorker.addEventListener('statechange', () => {
                                    if (newWorker.state === 'activated') {
                                        console.log('[PWA] New version available, reloading...');
                                        sessionStorage.setItem('sw_reloaded', 'true');
                                        window.location.reload();
                                    }
                                });
                            }
                        });
                    })
                    .catch(err => console.log('[PWA] Service worker registration failed:', err));
            });
        }
    </script>
    <?php if (!empty($mwPreviewEditorMode)): ?>
    <script src="synpdf-editor-extension.js?v=19"></script>
    <?php endif; ?>
</body>

</html>
