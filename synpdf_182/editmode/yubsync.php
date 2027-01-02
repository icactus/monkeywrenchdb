<?php
$yubsyncTutorial = defined('YUBSYNC_TUTORIAL') && YUBSYNC_TUTORIAL === true;
if (file_exists('session_config.php')) {
    require_once 'session_config.php';
} elseif (file_exists('../session_config.php')) {
    require_once '../session_config.php';
} elseif (file_exists('../../session_config.php')) {
    require_once '../../session_config.php';
} else {
    session_start();
}

$yubsyncSiteRoot = is_file(__DIR__ . '/../../site-navigation.php') ? dirname(__DIR__, 2) : dirname(__DIR__);
$syncReturnTo = $yubsyncTutorial ? 'editmode/yubsync-tutorial.php' : 'editmode/yubsync.php';
$syncUserId = (int) ($_SESSION['user_id'] ?? 0);
$syncRole = $_SESSION['user_role'] ?? '';
require_once __DIR__ . '/../../phpfiles/yubsync_access.php';
$isSyncAdmin = $syncUserId > 0 && mwEditmodeCanAccess($syncUserId, false);
$canSync = $isSyncAdmin;
if (!$canSync && $syncUserId > 0 && $syncRole === 'tester') {
    if ($yubsyncTutorial) {
        $canSync = true;
    } else {
        $canSync = mwYubSyncTesterHasLiveAccess($syncUserId);
    }
}
$mwYubSyncCsrfToken = $syncUserId > 0 ? mwCsrfToken() : '';
$canStampWithDownArrow = !$yubsyncTutorial && $isSyncAdmin && $syncUserId
    === (defined('MW_SUPER_ADMIN_USER_ID') ? MW_SUPER_ADMIN_USER_ID : 1);
$canEditSyncScore = $canStampWithDownArrow;
if ($yubsyncTutorial) {
    header('X-Robots-Tag: noindex, nofollow, noarchive');
    header('Cache-Control: private, no-store');
    if (!$canSync) http_response_code(403);
}
?>
<!DOCTYPE html>
<html>

<head>
    <meta name="robots" content="noindex">
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <title><?= $yubsyncTutorial ? 'Syncing tutorial' : 'Sync a recording' ?> | Monkey Wrench Database</title>
    <link rel="icon" type="image/png" sizes="32x32" href="/assets/img/favicon-32x32.png">
    <link rel="stylesheet" href="/assets/css/fonts.css?v=35">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:ital,wght@0,100..700;1,100..700&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="/assets/css/request-notifications.css?v=2">
    <link rel="stylesheet" href="/assets/css/leaderboard.css?v=1">
    <script>try { if (localStorage.getItem('darkMode') === '1') document.documentElement.classList.add('inverted'); } catch (e) {}</script>
    <script src="/js/yubsync-page.js?v=2" defer></script>
    <script src="/js/contact-email.js?v=2" defer></script>
    <?php if ($canSync): ?>
    <script>window.mwCsrfToken = <?= json_encode($mwYubSyncCsrfToken) ?>;
        window.yubsyncCanStampWithDownArrow = <?= json_encode($canStampWithDownArrow) ?>;
        window.yubsyncCanEditScore = <?= json_encode($canEditSyncScore) ?>;</script>
    <script src="/jquery.min.js"></script>
    <script src="/pdf.min.js"></script>
    <script src="/js/part-jumps.js?v=12"></script>
    <script src="/js/system-alignment.js?v=2"></script>
    <script src="synpdf-full-yubsync2.js?v=93"></script>
    <?php if ($canEditSyncScore): ?>
    <script src="barline-detect-v2.js?v=<?php echo filemtime(__DIR__ . '/barline-detect-v2.js'); ?>"></script>
    <?php endif; ?>
    <?php endif; ?>
    <style>
        html {
            width: 100%;
            height: 100%;
            margin: 0px;
            padding: 0px;
            background: var(--home-page);
        }

        body {
            width: 100%;
            height: 100%;
            margin: 0px;
            padding: 0px;
            background: var(--home-page);
            color: var(--home-ink);
            transition: filter 0.5s;
        }

        body {
            -webkit-tap-highlight-color: transparent;
            user-select: none;
            -webkit-user-select: none;
            -webkit-touch-callout: none;
        }

        body {
            display: flex;
            flex-direction: column;
        }

        label {
            display: block;
            white-space: nowrap;
        }

        input {
            vertical-align: middle;
        }

        input[type=checkbox] {
            margin-top: 7px;
        }

        input[type=number] {
            width: 3.5em;
        }

        input,
        select,
        button {
            border-radius: 4px;
            border: 1px solid #ccc;
            padding: 5px;
        }

        button,
        input[type="button"],
        input[type="submit"],
        input[type="reset"],
        select,
        option {
            cursor: pointer;
        }

        button:active {
            filter: brightness(.95);
            /* invert colors */
            transition: filter 0.1s;
        }

        .button-loading {
            position: relative;
            pointer-events: none;
            /* disable clicks */
            opacity: 0.7;
        }

        .button-loading::after {
            content: "";
            position: absolute;
            right: -22px;
            top: 50%;
            width: 16px;
            height: 16px;
            margin-top: -8px;
            border: 2px solid #fff;
            border-top: 2px solid #333;
            border-radius: 50%;
            animation: spin 0.6s linear infinite;
        }

        @keyframes spin {
            to {
                transform: rotate(360deg);
            }
        }

        audio {
            display: none;
            /* Hide default audio player */
            margin-right: 5px;
            vertical-align: middle;
        }

        #vid,
        #vidyub {
            display: none;
            /* Hide default video and YouTube container initially */
            z-index: 2;
        }

        #knop {
            /* Play button - remove */
            position: absolute;
            z-index: 2;
            display: none;
            margin: 5px;
        }

        #err {
            /* Error display - remove */
            flex: 0 0 5%;
            overflow: auto;
            margin: 0px;
            background-color: #eee;
            /* visibility: hidden; */
            /* This will be hidden by JS */
        }

        #medlbl {
            /* Label for local media file - remove */
            display: block;
            margin-top: 5px;
        }

        #yvdlbl {
            /* Label for YouTube ID - keep */
            display: flex;
            flex-direction: column;
            white-space: normal;
        }

        #yubid-wrapper {
            display: flex;
            margin-bottom: 10px;
            align-items: center;
            gap: 4px;
        }

        #drplbl,
        /* Label for Dropbox - remove */
        #yublbl {
            /* Label for "use youtube" checkbox - REMOVED */
            display: inline-block;
        }

        .tooltip-container {
            display: inline-block;
            flex-shrink: 0;
        }

        .tooltip-text {
            visibility: hidden;
            box-sizing: border-box;
            width: min(300px, 100%);
            background-color: #555;
            color: #fff;
            text-align: center;
            border-radius: 6px;
            padding: 5px 8px;
            position: absolute;
            z-index: 5;
            left: 0;
            top: 100%;
            opacity: 0;
            transition: opacity 0.3s;
            font-size: 14px;
            line-height: 1.4;
            white-space: normal;
            overflow-wrap: anywhere;
        }

        .tooltip-container:hover .tooltip-text {
            visibility: visible;
            opacity: 1;
        }

        /* The scroll extension is in screen pixels, outside the zoomed PDF. */
        #notation::after {
            content: "";
            display: block;
            height: var(--score-tail-space, 0px);
        }

        #rollijn {
            /* Score line cursor - keep */
            position: fixed;
            height: 0px;
            width: 1%;
            z-index: 1;
            top: 0;
        }

        /*can't do hidden position because needed for calcs*/
        #pdffile,
        /* PDF file input - remove */
        #mediafile,
        /* Media file input - remove */

        #yubload {
            /* YouTube loading message - keep */
            top: 10%;
        }

        #countin {
            /* Count-in dialog - keep */
            left: 40%;
            font-size: 10em;
            color: green;
            background: none;
            padding: 0px;
        }

        canvas {
            /* Canvas for PDF rendering - keep */
            display: block;
        }

        #menu {
            /* Main menu form - keep */
            background-color: #eee;
            display: none;
            /* Hidden initially */
        }

        #menu label,
        #sync_out label {
            padding: 0.2em;
            padding-left: 0.5em;
        }

        #menu label input[type=number] {
            margin: 3px;
            width: 4em;
            margin-right: 1em;
        }

        #menu label span,
        #sync_out span {
            display: inline-block;
            width: 8em;
            white-space: normal;
        }

        #mbar {
            /* Menu bar - keep */
            padding: 10px 4px 10px 4px;
            text-align: right;
            background-color: #eee;
        }

        #sync {
            /* Sync/Menu container - keep */
            position: fixed;
            right: 0px;
            top: 0px;
            font-size: inherit;
            /* visibility: hidden; */
            /* Hidden initially, shown by JS */
            z-index: 2;
            overflow-y: auto;
            overflow-x: hidden;
            max-height: 100%;
        }

        #sync #sync_out {
            /* Sync info display - keep */
            display: none;
            /* Hidden initially, shown by JS when sync enabled */
            background-color: #0ff;
        }

        #sync_info {
            /* Sync info text - keep */
            text-align: center;
            line-height: 1.5em;
        }

        #l8,
        #lq,
        #lp,
        #lj {
            /* Menu separators - keep */
            border-top: 2px dashed black;
            margin-top: 0.3em;
        }

        #saveDlg {
            /* Save dialog - keep */
            position: absolute;
            top: 5%;
            left: 10%;
            width: 80%;
            height: 80%;
            z-index: 3;
            background: #eee;
            display: none;
            margin: 0px;
            border: medium black ridge;
            box-shadow: 10px 10px 5px #8888ff;
            /* Changed box-shadow color slightly */
        }

        #saveDlg #div1 {
            height: 2%;
        }

        #saveDlg #div2 {
            height: 90%;
            width: 99%;
            /*fixes large gap after rendering*/
            margin-top: -1000%;
            overflow: scroll;
            background: white;
            display: inline-block;
            vertical-align: bottom;
        }

        #saveDlg #div4 {
            height: 90%;
            width: 1%;
            display: inline-block;
            vertical-align: bottom;
        }

        #saveDlg #div3 {
            height: 6%;
            overflow: hidden;
        }

        #saveDlg pre {
            margin: 0px;
            user-select: text;
            -webkit-user-select: text;
        }

        /*allow select save dialogue text */
        #saveDlg button {
            margin-left: 1em;
        }

        #help {
            /* Help content - keep */
            display: none;
            width: 90%;
            max-width: 800px;
            padding: 1%;
            background: white;
            position: absolute;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            z-index: 2;
            overflow-y: auto;
            max-height: 90%;
            border: grey double 5px;
        }

        #help {
            box-sizing: border-box;
            width: min(90%, 760px);
            padding: 20px;
            font: 15px/1.5 system-ui, sans-serif;
            overflow-wrap: anywhere;
        }

        .yubsync-editor .reptkn {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            z-index: 5;
            padding: 1px 2px;
            border-radius: 4px;
            white-space: nowrap;
        }

        .yubsync-editor .reptkn-label {
            appearance: none;
            margin: 0;
            padding: 0;
            border: 0;
            background: transparent;
            color: inherit;
            font: 600 12px/1.2 system-ui, sans-serif;
            white-space: pre-line;
            text-align: center;
            cursor: pointer;
        }

        .yubsync-editor .reptkn-label:focus-visible {
            outline: 2px solid currentColor;
            outline-offset: 2px;
        }

        .yubsync-editor .reptkn-selected {
            z-index: 6;
            padding: 2px 4px;
            background: #fffdf4;
            box-shadow: 0 0 0 1px currentColor;
        }

        .yubsync-editor .reptkn-delete {
            display: inline-grid;
            place-items: center;
            width: 18px;
            height: 18px;
            margin: 0;
            padding: 0;
            border: 1px solid currentColor;
            border-radius: 50%;
            background: #fff;
            color: #9b2c2c;
            font: 700 15px/1 system-ui, sans-serif;
            cursor: pointer;
        }

        #help h2 {
            margin: 0 0 8px;
            padding-right: 32px;
        }

        #help h3 {
            margin: 20px 0 8px;
        }

        #help li + li {
            margin-top: 8px;
        }

        #help .helptbl {
            width: 100%;
            margin-left: 0;
            border-collapse: collapse;
        }

        #help .helptbl td {
            padding: 7px 8px;
            border-bottom: 1px solid #ddd;
            vertical-align: top;
        }

        #help .helptbl td:first-child {
            text-align: center;
            width: 30%;
        }

        #help #closehelp {
            margin-top: 16px;
        }

        #help.showhlp {
            display: block;
        }

        #noklik {
            /* Overlay for dialogs - keep */
            position: absolute;
            width: 100%;
            height: 100%;
            background: rgb(0, 0, 0, 0.3);
            z-index: 1;
            display: none;
        }

        .dlog {
            /* Dialog style - keep */
            display: none;
            position: absolute;
            left: 30%;
            top: 30%;
            background: rgb(200, 200, 255);
            padding: 2em;
            z-index: 2;
        }

        .helptbl {
            /* Help table style - keep */
            border: thin black solid;
            margin-top: 0.5em;
            margin-bottom: 0.5em;
            margin-left: 3%;
            width: 97%;
            table-layout: fixed;
            border-collapse: collapse;
        }

        .helptbl td {
            padding: 0.2em;
            vertical-align: top;
        }

        .helptbl tr:nth-child(even) {
            background-color: #eee;
        }

        #closehelp {
            display: block;
            margin: auto;
        }

        .noheight {
            /* Used by JS to hide buttons container - keep */
            display: none !important;
        }

        .preimp {
            /* Style for import button - remove */
            color: red;
        }

        .dashed {
            /* Style for score line cursor - keep */
            border-bottom: thin dashed black;
        }

        .annmov {
            /* Style for movable annotations - keep */
            border: black dashed 1px;
        }

        .demaat,
        /* Style for measure cursor - keep */
        .maten {
            /* Style for measure lines - keep */
            pointer-events: none;
            position: absolute;
        }

        @media (hover: hover) {
            #mbar:hover {
                background: #aaa;
                cursor: pointer;
            }

            #drplbl:hover,
            /* Style for Dropbox label - remove */
            #yublbl:hover {
                /* Style for YouTube label - REMOVED */
                background: #aaa;
            }

            #err:hover {
                /* Style for error display - remove */
                height: 50%;
                width: 100%;
                position: absolute;
                top: 50%;
            }

            #rollijn:hover,
            .rolgroen {
                cursor: row-resize;
                background: rgba(0, 255, 0, 0.3);
            }

            #menu label:hover,
            #sync_out label:hover {
                background: #aaa;
                cursor: pointer;
            }
        }

        section1 {
            /* Top section - keep */
            background: -webkit-linear-gradient(42deg, rgba(255, 250, 0, 1) 0%, rgba(125, 255, 66, 1) 31%, rgba(0, 212, 255, 1) 100%);
        }

        section2 {
            /* Main content section - keep */
            height: 100%;
            display: flex;
            margin-top: 10px;
            margin-left: 20px;
            /*overflow-x: hidden; Hiding because R refresh keeps moving canvas*/
        }

        #notation {
            /* Score display area - keep */
            width: 1000px;
            /* This might need adjustment or be dynamic */
            overflow-y: scroll;
            overflow-x: auto;
            position: relative;
            background: #f8f8f8;
        }

        #notation-loader {
            position: absolute;
            inset: 0;
            display: none;
            /* JS toggles this */
            align-items: center;
            justify-content: center;
            background: linear-gradient(to bottom,
                    rgba(255, 255, 255, .85),
                    rgba(255, 255, 255, .65));
            z-index: 50;
            pointer-events: none;
        }

        #notation-loader .nl-wrap {
            width: min(420px, 90%);
        }

        #notation-loader .nl-line {
            height: 6px;
            width: 0%;
            border-radius: 3px;
            background: #00d4ff;
            transition: width .2s;
            box-shadow: 0 0 0 1px rgba(0, 0, 0, .06) inset;
        }

        #notation-loader .nl-text {
            margin-top: .5rem;
            font: 600 14px/1 system-ui, sans-serif;
            color: #333;
            text-align: center;
        }

        sidecontent {
            /* Right sidebar - keep */
            width: 300px;
            margin-top: 100px;
            padding: 1em;
            background-color: #f3f6fc;
        }

        #player-wrapper {
            position: fixed;
            top: 200px;
            right: 0;
            z-index: 2;
        }

        #vidyub {
            /* YouTube player container - keep */
            width: 320px !important;
            height: 200px;
        }

        #database-menus {
            /* Container for database forms */
            display: flex;
            flex-direction: row;
            max-width: calc(100vw - 300px);
            flex-wrap: nowrap;
            gap: 8px;
        }

        .dropdown-menu {
            /* Style for dropdowns - keep */
            width: 100%;
        }

        .inputform,
        .stepbox {
            display: flex;
            flex: 1;
            flex-direction: column;
            align-items: stretch;
            justify-content: flex-start;
            gap: 10px;
            margin: 8px 0 8px 12px;
            padding: 12px;
            border: 1px solid #e0e0e0;
            border-radius: 8px;
            background: linear-gradient(to bottom, #ffffff, #f7f7f7);
            box-shadow: 0 2px 5px rgba(0, 0, 0, 0.05);
            box-sizing: border-box;
        }

        .inputform h2,
        .stepbox h2 {
            margin: 0 0 5px 0;
            padding: 0;
            font-family: sans-serif;
            font-size: 1.2em;
            color: #333;
        }

        .stepbox p {
            margin: 4px;
        }

        #lm,
        #lp,
        #lv,
        #l2,
        #l3,
        #lg,
        #lo,
        #l7,
        #ld,
        #ln {
            display: none;
        }

        .step-wrapper {
            display: flex;
            flex-direction: column;
            align-items: stretch;
        }

        #piece_id1,
        #recordingsAlready {
            max-width: 250px;
        }

        #sync-part {
            width: 100%;
        }

        #yubfile {
            display: flex;
            flex-direction: row;
        }

        .label-wrapper {
            position: relative;
            display: flex;
            flex-direction: row;
        }

        #step3-container {
            display: flex;
            flex-direction: column;
            flex-wrap: wrap;
            align-items: flex-start;
            gap: 10px;
        }

        .step3-row {
            display: flex;
            align-items: flex-end;
            gap: 10px;
        }
    </style>
    <link rel="stylesheet" href="yubsync-live-edit.css?v=19" />
    <?php if ($yubsyncTutorial): ?>
    <link rel="stylesheet" href="yubsync-tutorial.css?v=15" />
    <?php endif; ?>
</head>

<body class="yubsync-editor<?= $canSync ? '' : ' yubsync-locked' ?><?= $yubsyncTutorial ? ' yubsync-tutorial' : '' ?>">
    <header id="yubsync-site-header">
        <a class="yubsync-brand" href="/" aria-label="Monkey Wrench Database home">
            <img id="monkey-logo" src="/assets/img/monkeywrench-monkey100x100.png" width="46" height="46" alt="">
            <span class="yubsync-brand-text">
                <span class="yubsync-brand-title">MONKEY WRENCH DATABASE</span>
                <span class="yubsync-brand-tagline">sheet music synced with youtube</span>
            </span>
        </a>
        <nav class="yubsync-header-nav" aria-label="Site navigation">
            <span class="yubsync-page-label"><?= $yubsyncTutorial ? 'Syncing tutorial' : 'Sync a recording' ?></span>
            <?php if (!$yubsyncTutorial && $canSync): ?><a href="yubsync-tutorial.php">Try the tutorial</a><?php endif; ?>
            <button type="button" id="helpm" aria-controls="help" title="Help (H)">Help</button>
            <a href="/">Library <span aria-hidden="true">↗</span></a>
            <?php
            $standaloneNavigation = true;
            $navigationSyncPage = true;
            $navigationReturnTo = $syncReturnTo;
            $isAdmin = $isSyncAdmin;
            require $yubsyncSiteRoot . '/site-navigation.php';
            ?>
        </nav>
    </header>
    <?php if ($canSync): ?>
    <?php $piecesArray = []; if (!$yubsyncTutorial) include "../../phpfiles/get_pieces_and_composers.php"; ?>
    <section1 id="yubsync-sidebar" aria-label="Sync setup and controls">
        <div id="player-wrapper">
            <div id="vidyub"> </div>
        </div>
        <?php if ($yubsyncTutorial): ?><div id="tutorial-player-prompt"></div><?php endif; ?>
        <div id="yubsync-timing-strip" role="group" aria-label="Playback and timing" hidden>
            <form id="spdlbl">
                <label for="speed">Speed</label>
                <input id="speed" type="number" min="0.1" step="0.05" max="2.0"
                    title="0.1 <= float <= 2.0">
            </form>
            <div id="sync_info"></div>
            <div id="yubsync-offset-control" hidden>
                <span id="yubsync-offset-label">First measure start</span>
                <output id="yubsync-offset-value" aria-labelledby="yubsync-offset-label">—</output>
            </div>
        </div>
        <?php if ($yubsyncTutorial): ?><div id="tutorial-sidebar-prompt"></div><?php endif; ?>
        <div id="sync">
            <div id="mbar">
            </div>
            <form id="menu">
                <label id="snclbl" hidden><input id="synbox" type="checkbox" tabindex="-1" aria-hidden="true" /></label>
                <label id="lm"><span>advanced:</span> <input id="advncd" type="checkbox" /></label>
                <label class="mnrm" id="lp"><span>full screen:</span> <input id="fscr" type="checkbox" /></label>
                <label class="mnrm" id="lv"><span>save preload:</span><button id="show"
                        type="button">save</button></label>
                <label class="mnrm" id="l2"><span>line cursor:</span> <input id="lncsr" type="checkbox" /></label>
                <label class="mnrm" id="l3"><span>speed ctrl:</span> <input id="spdctl" type="checkbox" /></label>
                <label class="mnrm" id="lg"><span>loop mode:</span> <input id="loop" type="checkbox" /></label>
                <label class="mnrm" id="lo"><span>annotate:</span> <input id="annot" type="checkbox" /></label>
                <label class="mnrm" id="l7"><span>hide player:</span> <input id="noplyr" type="checkbox" /></label>
                <label class="mnrm" id="ld"><span>hide dashes:</span> <input id="nodash" type="checkbox" /></label>
                <label class="mnrm" id="ln"><span>count in:</span> <input id="cntin" type="checkbox" /></label>
                <label class="mexp" id="l8"><span>line threshold:</span> <input type="number" id="drmpl" min="0.1"
                        step="0.1" max="1.0" title="0.1 <= float <= 1.0"></label>
                <label class="mexp" id="lk"><span>cluster threshold:</span> <input type="number" id="drmpl2" min="0.0"
                        step="0.1" max="4.0" title="0.1 <= float <= 4.0"></label>
                <label class="mexp" id="le"><span>skip:</span> <input type="number" id="skipn" min="0" step="1"
                        title="integer >= 0"></label>
                <label class="mexp" id="ll"><span>select:</span> <input type="number" id="seln" min="0" step="1"
                        title="integer >= 0"></label>
                <label class="mexp" id="l9"><span>first quarter:</span> <input type="checkbox" id="eerst"></label>
                <label class="mexp" id="lf"><span>prefer systems:</span> <input type="checkbox" id="sysprf"></label>
                <label class="mexp" id="lh"><span>single staves:</span> <input id="onestf" type="checkbox"></label>
                <label class="mexp" id="lq"><span>black threshold:</span> <input type="number" id="zwgrens" min="0"
                        step="0.1" max="1"></input></label>
                <label class="mexp" id="lr"><span>before / after threshold:</span> <input type="number" id="voorna"
                        min="0" step="0.01" max="1"></input></label>
                <label class="mexp" id="ls"><span>barline threshold:</span> <input type="number" id="mtdrmpl" min="0"
                        step="0.01" max="1"></input></label>
                <label class="mexp" id="lt"><span>dx:</span> <input type="number" id="dx" min="1" step="1"
                        max="30"></input></label>
                <label class="mexp" id="lu"><span>page number:</span> <input type="number" step="1" min="1"
                        id="pagenum"></input></label>
                <label class="mexp" id="l6"><span>page width:</span> <input type="number" step="10" min="1000"
                        id="fixwd"></label>
                <label class="mexp" id="lj"><span>no menu:</span> <input id="no_menu" type="checkbox"></label>
                <label class="mexp" id="lc"><span>pdf data:</span> <input id="wpdf" type="checkbox"></label>
            </form>
            <div id="sync_out">
                <button type="button" id="yubsync-end-here" hidden disabled title="Make the highlighted measure the final synced measure">End sync here</button>
                <div id="yubsync-progress-status" role="status" aria-live="polite"></div>
                <label hidden><span><button id="reset">Backspace</button></span> one measure</label>
            </div>
        </div>
        <input id="knop" type="button" value="play" style="display: none;">
        <div id="database-menus-wrapper"<?= $yubsyncTutorial ? ' hidden' : '' ?>>
            <div id="database-menus">
                <!-- Superuser correction shortcuts work without displaying a toolbar. -->
                <p id="yubsync-edit-status" role="status" aria-live="polite" hidden></p>
                <div id="yubsync-edit-toolbar" role="toolbar" aria-label="Score corrections" hidden>
                    <span>Score corrections</span>
                    <button type="button" data-yub-edit="movement" title="Mark and optionally name movement or variation starts" aria-pressed="false">Movement starts <kbd>Shift+M</kbd></button>
                    <button type="button" data-yub-edit="q" title="Q: edit barlines. Long-click the same measure twice to repeat it. Alt-click the last barline to link a wrapped measure." aria-pressed="false">Barlines <kbd>Q</kbd></button>
                    <button type="button" data-yub-edit="w" title="Draw a staff: click two opposite corners (W)" aria-pressed="false">Draw staff <kbd>W</kbd></button>
                    <button type="button" data-yub-edit="s" title="Split a multimeasure rest (S)" aria-pressed="false">Split rest <kbd>S</kbd></button>
                    <button type="button" data-yub-edit="y" title="Refit a staff, drag to merge systems, or Ctrl-click to merge the page (Y)" aria-pressed="false">Refit / merge <kbd>Y</kbd></button>
                    <button type="button" id="yubsync-edit-undo" disabled>Undo edit</button>
                    <button type="button" id="yubsync-edit-save" disabled>Save changes</button>
                    <button type="button" id="yubsync-edit-cancel" disabled>Cancel edits</button>
                </div>
                <div class="step-wrapper">
                    <form class="inputform" id="loadScore" method="POST">
                        <div>
                            <h2>1. Piece</h2>
                        </div>
                        <div class="sync-piece-picker">
                            <label for="piece_id1">1) Select Piece to Sync</label>
                            <input id="sync-piece-search" type="search" role="combobox" autocomplete="off" spellcheck="false"
                                aria-autocomplete="list" aria-expanded="false" aria-controls="sync-piece-results"
                                placeholder="Search composer, piece or ID" hidden>
                            <div id="sync-piece-results" role="listbox" aria-label="Pieces" hidden></div>
                            <select class="dropdown-menu" id="piece_id1">
                                <option value="">Select piece...</option>
                                <?php foreach ($piecesArray as $pieceId => $pieceName): ?>
                                    <option value="<?php echo (int) $pieceId; ?>"><?php echo htmlspecialchars((string) $pieceName, ENT_QUOTES, 'UTF-8'); ?></option>
                                <?php endforeach; ?>
                            </select>
                        </div>
                        <div>
                            <div class="label-wrapper">2) Select Part
                                <div class="tooltip-container">
                                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none"
                                        xmlns="http://www.w3.org/2000/svg"
                                        style="height: 1em; padding-bottom:4px; margin-left:4px; width: auto; vertical-align: middle;">
                                        <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor"
                                            stroke-width="2" />
                                        <text x="12" y="14" font-family="Georgia, serif" font-size="14"
                                            font-weight="bold" fill="currentColor" text-anchor="middle"
                                            alignment-baseline="middle">
                                            i
                                        </text>
                                    </svg>
                                    <span class="tooltip-text">Full score or piano score are best for syncing.</span>
                                </div>
                            </div>
                            <select class="dropdown-menu" id="sync-part">
                                <option value="">Select part...</option>
                            </select>
                        </div>
                        <div>
                            <button type="button" id="loadBtn">Load</button>
                        </div>
                    </form>
                </div>
                <div class="step-wrapper" id="buttons">
                    <div class="inputform" id="medbts">
                        <div>
                            <h2>2. Recording</h2>
                        </div>
                        <div>
                            <label for="recordingsAlready">Check Already Synced Recordings</label>
                            <select class="dropdown-menu" id="recordingsAlready">
                                <option value="">-- Existing Recordings --</option>
                            </select>
                        </div>
                        <div id="yubfile">
                            <label id="yvdlbl">
                                <div class="label-wrapper">Youtube id to sync:
                                    <div class="tooltip-container">
                                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none"
                                            xmlns="http://www.w3.org/2000/svg"
                                            style="height: 1em; padding-bottom:4px; margin-left:4px; width: auto; vertical-align: middle;">
                                            <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor"
                                                stroke-width="2" />
                                            <text x="12" y="14" font-family="Georgia, serif" font-size="14"
                                                font-weight="bold" fill="currentColor" text-anchor="middle"
                                                alignment-baseline="middle">
                                                i
                                            </text>
                                        </svg>
                                        <span class="tooltip-text">The YouTube ID is the string of characters found at
                                            the very end of the video's URL.<br>For example, dQw4w9WgXcQ in
                                            https://youtube.com/watch?v=dQw4w9WgXcQ.</span>
                                    </div>
                                </div>
                                <div id="yubid-wrapper">
                                    <input type="text" id="yubid" size="16" placeholder="e.g., dQw4w9WgXcQ"
                                        title="11 characters" pattern="[A-Za-z0-9\-_]{11}" />
                                    <input type="button" id="yknp" value="Load" />
                                    <label id="yublbl">use youtube:<input id="yubuse" type="checkbox"
                                            tabindex="4" /></label>
                                </div>
                            </label>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </section1>
    <section2 id="yubsync-workspace">
      <div id="yubsync-score">
        <div id="yubsync-zoom-toolbar" role="group" aria-label="Score zoom">
            <button type="button" id="yubsync-zoom-out" aria-label="Zoom out" title="Zoom out" disabled>
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M15 15l6 6M6 10h8"/></svg>
            </button>
            <output id="yubsync-zoom-value" aria-live="polite" aria-label="Score zoom">100%</output>
            <button type="button" id="yubsync-zoom-in" aria-label="Zoom in" title="Zoom in" disabled>
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M15 15l6 6M6 10h8M10 6v8"/></svg>
            </button>
            <?php if ($yubsyncTutorial): ?>
            <div class="tutorial-actions">
                <button type="button" id="tutorial-restart" disabled>Start over</button>
            </div>
            <p id="tutorial-progress" aria-live="polite"></p>
            <?php endif; ?>
            <button type="button" id="yubsync-show-details" class="yubsync-overlay-open" hidden>Recording details</button>
        </div>
        <div id="yubsync-score-stage">
        <?php if ($yubsyncTutorial): ?>
        <aside id="tutorial-lesson" aria-labelledby="tutorial-title">
            <button type="button" id="tutorial-close" class="yubsync-overlay-close" aria-label="Close tutorial step" title="Close tutorial step">×</button>
            <h2 id="tutorial-title">Loading your exercise…</h2>
            <div role="status">
                <p id="tutorial-copy">Preparing the score and recording.</p>
                <div id="tutorial-mark-help" hidden>
                    <ul class="tutorial-instructions">
                        <li>Use <kbd>Ctrl</kbd> + <kbd>←</kbd> / <kbd>→</kbd> to move the first marker a little before the music starts.
                            For this video, set <strong>First measure start</strong> to <strong>0:00.0</strong>.</li>
                        <li>Press <kbd>Left Arrow</kbd> to go back to the marker and listen. Use <kbd>Spacebar</kbd> to pause or resume.</li>
                    </ul>
                    <p>If it’s easier, mark a few more measures with <kbd>B</kbd> first. Then use <kbd>Left Arrow</kbd>
                        to return to measure 1 and adjust the start.</p>
                </div>
                <ul id="tutorial-follow-help" class="tutorial-instructions" hidden>
                    <li>Keep pressing <kbd>B</kbd> at the start of each measure.</li>
                    <li>If you make a mistake, press <kbd>Backspace</kbd> to clear the highlighted marker and any after it.</li>
                    <li>To pick up the tempo, press <kbd>Left Arrow</kbd> to go back a few marked measures.
                        Press <kbd>Spacebar</kbd> if paused. Listen through those measures, then press <kbd>B</kbd> at the next unmarked one.</li>
                </ul>
                <ul id="tutorial-repeat-help" class="tutorial-instructions" hidden>
                    <li>Press <kbd>Spacebar</kbd> to pause.</li>
                    <li><kbd>Shift-click</kbd> this measure, then <kbd>Shift-click</kbd> measure <span id="tutorial-repeat-destination"></span> to add the repeat.</li>
                    <li>Press <kbd>Left Arrow</kbd> a few times to go back, then press <kbd>Spacebar</kbd> to resume.
                        Listen through the marked measures. After marking the repeat, continue pressing <kbd>B</kbd>
                        to take the repeat and continue marking measures.</li>
                    <li>If the timing is off, press <kbd>Backspace</kbd> on the mistimed measure and try again.</li>
                    <li>You can also use this <kbd>Shift-click</kbd> method to jump forward for cuts or second endings.</li>
                </ul>
            </div>
        </aside>
        <?php endif; ?>
            <div id="notation" tabindex="-1"> </div>
            <aside id="yubsync-guide" role="status" aria-live="polite" hidden>
                <button type="button" id="yubsync-guide-close" class="yubsync-overlay-close" aria-label="Close syncing tip" title="Close syncing tip">×</button>
                <span id="yubsync-guide-eyebrow">GET STARTED</span>
                <h2 id="yubsync-guide-title">Ready to sync</h2>
                <p id="yubsync-guide-copy"></p>
                <p id="yubsync-guide-keys"><kbd>Space</kbd> Pause / resume <span>·</span> <kbd>Backspace</kbd> Redo a measure</p>
                <label class="yubsync-tip-choice"><input id="yubsync-hide-tips" type="checkbox"> Do not show again</label>
            </aside>
            <div id="yubsync-completion" role="region" aria-labelledby="yubsync-completion-title" hidden>
                <div class="yubsync-completion-card">
                    <button type="button" id="yubsync-completion-close" class="yubsync-overlay-close" aria-label="Close recording details" title="Close recording details">×</button>
                    <span id="yubsync-completion-eyebrow" class="yubsync-completion-eyebrow"<?= $yubsyncTutorial ? ' hidden' : '' ?>>ALL MEASURES SYNCED</span>
                    <h2 id="yubsync-completion-title">Sync complete</h2>
                    <p id="yubsync-completion-copy">Fill in the recording information and submit. Leave unknown details blank.</p>
                    <form id="addnewrecordingform" method="POST" hidden>
                        <div class="yubsync-recording-fields">
                            <div>
                                <label for="conductor_name">Conductor / soloist</label>
                                <input type="text" id="conductor_name" name="conductor_name" placeholder="First Last" />
                            </div>
                            <div>
                                <label for="year">Year performed</label>
                                <input type="text" id="year" name="year" placeholder="Year performed, not uploaded" />
                            </div>
                            <div class="yubsync-ensemble-field">
                                <label for="ensemble_name">Ensemble name</label>
                                <input type="text" id="ensemble_name" name="ensemble_name" placeholder="Ensemble name in English" />
                            </div>
                        </div>
                        <input type="hidden" name="piece_id" id="piece_id" />
                        <input type="hidden" name="offset_js" id="offset_js" />
                        <input type="hidden" name="youtube_id" id="youtube_id" />
                        <input type="hidden" name="times_arr_data" id="times_arr_data" />
                        <input type="submit" value="Submit recording" disabled />
                        <div id="yubsync-submit-status" role="status" aria-live="polite"></div>
                    </form>
                    <?php if (!$yubsyncTutorial): ?>
                    <button type="button" id="yubsync-resume-sync" hidden
                        title="Remove the closing marker and return to the last timed measure">Resume syncing</button>
                    <?php else: ?>
                    <div id="tutorial-results" hidden aria-live="polite"></div>
                    <button type="button" id="tutorial-try-again" hidden>Try again</button>
                    <?php endif; ?>
                </div>
            </div>
        </div>
      </div>
        <sidecontent>
        </sidecontent>
    </section2>
    <div id="wait" class="dlog"></div>
    <div id="loadmsg" class="dlog"></div>
    <pre id="yubload" class="dlog">Youtube player loading, please wait ...</pre>
    <div id="countin" class="dlog"></div>
    <div id="saveDlg">
        <div id="div1"></div>
        <div id="div4"></div>
        <div id="div2">
            <pre></pre>
        </div>
        <div id="div3">
            <button id="saveok">Close</button>
            <button id="save">Save</button>
            <span>When the save button gives a (false) security error, select and save all text above as .js
                file.</span>
        </div>
    </div>
    <div id="saveDiv" style="display:none;"></div>
    <div id="render" class="dlog" style="left:5%; padding:0.5em;"></div>
    <div id="noklik"></div>
    <?php else: ?>
    <main class="yubsync-access-panel">
        <?php if ($yubsyncTutorial): ?>
            <h1>Syncing tutorial</h1>
            <p>Sign in with an administrator or tester account to open the tutorial.</p>
        <?php else: ?>
            <h1>Sync a recording</h1>
            <p><?= $syncUserId > 0 ? 'Live syncing requires account approval.' : 'Sign in with an approved account to sync a recording.' ?></p>
        <?php endif; ?>
        <?php if ($syncUserId <= 0): ?>
            <a class="yubsync-sign-in" href="/auth_login.php?provider=google&amp;return_to=<?= rawurlencode($syncReturnTo) ?>">Sign in with Google</a>
        <?php endif; ?>
    </main>
    <?php endif; ?>
    <div id="help">
        <button type="button" id="help-close" class="yubsync-overlay-close" aria-label="Close Help" title="Close Help">×</button>
        <h2>How to sync a recording</h2>
        <p>Match the score to the recording by pressing <b>B</b> as you follow the music.</p>
        <p>Use speakers or wired headphones. Wireless headphones can add a delay and affect your timings.</p>

        <?php if ($yubsyncTutorial): ?>
        <p>Use <b>Speed</b> beneath the video or the <b>+</b> and <b>−</b> keys to change playback speed.
            At first it may be easier to sync at a slower speed. As you get better you can try syncing all the way up to 2x speed.</p>
        <ol>
            <li><b>Start the recording.</b> Click <b>Play</b>, then press <b>B</b> when you hear the music start.</li>
            <li><b>Check the starting point.</b> Use <b>Ctrl + Left / Right</b> to move the first marker a little before the music starts.
                For this video, set <b>First measure start</b> to <b>0:00.0</b>. Press <b>Left Arrow</b> to go back and listen.
                Use <b>Spacebar</b> to pause or resume. You can also mark a few more measures first, then return to measure 1 and adjust the start.</li>
            <li><b>Mark each measure.</b> Press <b>B</b> at the start of each measure. To redo a timing,
                find the measure with <b>Left / Right</b>, then press <b>Backspace</b> to clear its marker and any after it.
                Go back a few marked measures and listen to pick up the tempo. Resume pressing <b>B</b> at the next unmarked measure.</li>
            <li><b>Mark the repeat.</b> Press <b>Spacebar</b> to pause. <b>Shift-click</b> the <b>From</b> measure,
                then <b>Shift-click</b> the <b>To</b> measure. Go back a few measures, resume playback, and keep pressing
                <b>B</b> at the start of every measure on the second pass. Use the same <b>Shift-click</b> method for forward jumps
                in cuts or second endings.</li>
            <li><b>Finish and compare.</b> Press <b>B</b> a few seconds after the final cutoff, then choose
                <b>Submit tutorial</b> to compare your timings with the official sync.
                Refreshing this page starts a new attempt.</li>
        </ol>
        <?php else: ?>
        <?php if ($canSync): ?>
        <label class="yubsync-tip-choice"><input id="yubsync-show-tips" type="checkbox" checked> Show syncing tips</label>
        <?php endif; ?>
        <ol>
            <li><b>Load the score.</b> In Step 1, choose the piece and part, then click <b>Load</b>.
                A full score or piano score usually works best.</li>
            <li><b>Load the recording.</b> In Step 2, enter the YouTube video ID, click <b>Load</b>,
                then click the video to start playback. Syncing is ready automatically after the score loads.</li>
            <li><b>Follow the measures.</b> Press the first <b>B</b> about a second before the first note.
                Then press <b>B</b> on the first beat of each next measure.
                Each press records a timing and advances the highlight.</li>
            <li><b>Redo a mistake.</b> Press <b>Backspace</b> to go back one measure and erase its timing
                and any following timings. Continue with <b>B</b> to record them again.</li>
            <li><b>Mark the conclusion.</b> Make the final <b>B</b> press a few seconds after the final cutoff
                of the piece. This ends syncing.</li>
            <li><b>Fill in the information and submit.</b> After the final B press, fill in the recording information
                that appears over the score and click <b>Submit recording</b>. Leave any unknown details blank.</li>
        </ol>
        <?php endif; ?>

        <h3>Essential controls</h3>
        <table class="helptbl">
            <tr>
                <td><b>B</b></td>
                <td>Record a timing and advance to the next measure while syncing.</td>
            </tr>
            <tr>
                <td><b>Space</b></td>
                <td>Pause or resume playback.</td>
            </tr>
            <tr>
                <td><b>Backspace</b></td>
                <td>Go back one measure and erase its timing and any following timings.</td>
            </tr>
            <tr>
                <td><b>Left / Right Arrow</b></td>
                <td>Listen from the previous or next recorded measure. Left at measure one replays its start.
                    If paused, press Space to play.</td>
            </tr>
            <tr>
                <td><b>+</b> / <b>&minus;</b></td>
                <td>Increase or decrease playback speed.</td>
            </tr>
            <tr>
                <td><b>T</b></td>
                <td>Cycle through Top, Middle, and Bottom alignment for systems taller than the score window.</td>
            </tr>
            <tr>
                <td><b>H</b></td>
                <td>Open or close Help.</td>
            </tr>
        </table>

        <h3>Fine-tune timing</h3>
        <p>Pause playback to make precise adjustments. The strip beneath the video shows the current measure,
            its duration, and the first measure’s start time in the recording.</p>
        <table class="helptbl">
            <tr>
                <td><b>Shift + →</b></td>
                <td>Lengthen the current highlighted measure by 0.1 seconds.</td>
            </tr>
            <tr>
                <td><b>Shift + ←</b></td>
                <td>Shorten the current highlighted measure by 0.1 seconds.</td>
            </tr>
            <tr>
                <td><b>Ctrl + →</b></td>
                <td>Move 1st measure start later by 0.1 seconds.</td>
            </tr>
            <tr>
                <td><b>Ctrl + ←</b></td>
                <td>Move 1st measure start earlier by 0.1 seconds.</td>
            </tr>
        </table>
        <p>Use <b>Shift + Left / Right</b> after recording the next measure’s start.
            Use <b>Backspace</b> to redo a mistimed press.</p>

        <h3>Jumps</h3>
        <p><b>Shift-click</b> or press and hold to select the <b>From</b> measure first, then the <b>To</b> measure.
            The jump goes from the end of the first selected measure to the start of the next selected measure.
            Matching numbers pair the markers. For a first and second ending, mark the first ending From and the
            second ending To.</p>
        <p>Each jump pair is used once. Press <b>G</b> to delete the most recently added Jump pair or click either jump mark and press/click delete.</p>
        <?php if ($canEditSyncScore): ?>
        <h3>Score repeats in Q mode</h3>
        <p>Press <b>Q</b> and long-click the same measure twice to give it a second timing slot in this score.
            Hold each click for over half a second. For a longer repeat, long-click the last measure, then the first.
            Mark pairs in playback order. In Q mode, <b>G</b> cancels a pending mark or removes the last score jump.</p>
        <p>Press <b>Q</b> again to resume normal clicks. Stamp both passes with <b>B</b>.
            Submitting saves the correction to this score for all recordings. Other parts stay unchanged.</p>
        <?php endif; ?>
        <button type="button" id="closehelp">Close Help</button>
    </div>
    <?php if ($canSync): ?>
    <div id="yubsync-split-popup" role="status" aria-live="polite" hidden></div>
    <?php if ($yubsyncTutorial): ?><script src="yubsync-tutorial.js?v=28"></script><?php endif; ?>
    <script src="yubsync-tools.js?v=102"></script>
    <?php if (!$yubsyncTutorial): ?>
    <script src="/js/yubsync-piece-search.js?v=1"></script>
    <?php if ($canEditSyncScore): ?>
    <script src="yubsync-live-edit.js?v=21"></script>
    <?php endif; ?>
    <script src="yubsync-progress.js?v=8"></script>
    <?php endif; ?>
    <?php endif; ?>
    <?php $siteInformationIncludeHelp = false; require $yubsyncSiteRoot . '/site-information.php'; ?>
    <button type="button" id="darkmode-fab" aria-label="Toggle dark mode" title="Toggle dark mode" aria-pressed="false">
        <svg class="darkmode-icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20.9 13a9 9 0 0 1-9.9-9.9A9 9 0 1 0 20.9 13Z"/></svg>
        <svg class="darkmode-icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
    </button>
</body>

</html>
