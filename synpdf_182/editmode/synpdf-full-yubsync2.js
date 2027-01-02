//~ Copyright (C) 2023-2025: Isaac Trapkus
//~ Revision: 182, Copyright (C) 2015-2023: Willem Vree, contributions Stéphane David.
//~ This program is free software; you can redistribute it and/or modify it under the terms of the
//~ GNU General Public License as published by the Free Software Foundation; either version 2 of
//~ the License, or (at your option) any later version.
//~ This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
//~ without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
//~ See the GNU General Public License for more details. <http://www.gnu.org/licenses/gpl.html>.

pdfjsLib.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';


var playing$$module$mixer = 0,
    sampleRate$$module$mixer = 44100,
    audioCtx$$module$mixer, urls$$module$mixer, audbuf$$module$mixer = [],
    audnode$$module$mixer = [],
    analyser$$module$mixer, fft_size$$module$mixer = 2048,
    anaData$$module$mixer = new Float32Array(fft_size$$module$mixer),
    vuMeter$$module$mixer, masterGain$$module$mixer, trackGain$$module$mixer = [],
    trackMute$$module$mixer = [],
    trackPan$$module$mixer = [],
    tracksOn$$module$mixer, tracksOnPrev$$module$mixer, soloTrk$$module$mixer, startTime$$module$mixer, playPos$$module$mixer =
        0,
    playbtn$$module$mixer, posElm$$module$mixer, progressElm$$module$mixer, nframes$$module$mixer = 0,
    animFrame$$module$mixer, vumax$$module$mixer = 0,
    duration$$module$mixer, wasplaying$$module$mixer = 0,
    trkhrz$$module$mixer = '<div class="trkblk"><span>XXX</span>\n    <div>\n        <input id="muteYYY" type="button" value="mute">\n        <input id="soloYYY" type="button" value="solo">\n    </div>\n    <div><span>vol</span><input id="volYYY" type="range"></div>\n    <div><span>pan</span><input id="panYYY" type="range"></div>\n</div>',
    trkvrt$$module$mixer = '<div class="trkblk"><span>XXX</span>\n    <div>\n        <input id="muteYYY" type="button" value="mute">\n        <input id="soloYYY" type="button" value="solo">\n    </div>\n    <div class="volpan">vol pan</div>\n    <div>\n        <input id="volYYY" type="range" orient="vertical" class="vert">\n        <input id="panYYY" type="range" orient="vertical" class="vert">\n    </div>\n</div>',
    mstvrt$$module$mixer = '<div class="mstvrt"><span><b>master</b></span>\n    <div><input id="mute5" type="button" value="mute"></div>\n    <div>vol VU</div>\n    <div>\n        <input id="mstr" type="range" orient="vertical" class="vert">\n        <meter id="vu" class="mtrvrt" max="2" value="0" high="1.5">VU</meter>\n    </div>\n</div>',
    msthrz$$module$mixer = '<div class="trkblk"><span><b>Master</b></span>\n    <div><input id="mute5" type="button" value="mute"></div>\n    <div><span>vol</span><input id="mstr" type="range"></div>\n    <div><span>VU</span><meter id="vu" class="mtrhrz" max="2" value="0" high="1.5">VU</meter></div>\n</div>',
    posblk$$module$mixer = '<div class="posblk">\n    <div><span>time: </span><span id="pos"></span></div>\n    <input type="range" id="pro2" min="0" max="1" step="0.01">\n    <input id="play" type="button" value="play">\n</div>',
    CSSmixer$$module$mixer = "\n.trkblk { display: flex; flex-direction: column; justify-content: space-around; align-items: center;\n    border: solid black 1px; padding: 5px; }\n.trkblk > div { margin-top: 5px; }\n.mstvrt { display: flex; flex-direction: column; justify-content: space-around; align-items: center;\n    padding: 3px; border: solid black 1px; min-width: 80px; }\n.mstvrt > div { margin-top: 5px; }\n.mstvrt #mstr { margin-left: -20px; }\n.msthrz { display: flex; flex-direction: column; align-items: center; margin: 7px; }\n#play { margin: 5px; width: 4em; }\n#pos  { width: 4em; }\n.vert { appearance: slider-vertical; width: 20px }\n.mtrhrz { width: 120px; }\n.mtrvrt { position: absolute; width: 130px; margin-left: 10px; transform-origin: 100% 0; \n          transform: translate(-100%,10%) rotate(-90deg); }\n.posblk { margin-top: 10px; padding: 3px; text-align: center;\n          display:flex; flex-direction: column; justify-content: center; align-items: center; }\n";

function logerr$$module$mixer(a) {
    const err = document.getElementById("err");
    if (err) err.innerText += a + "\n";
}

function readAudio$$module$mixer(a) {
    return $jscomp.asyncExecutePromiseGeneratorProgram(function (b) {
        return b.return(new Promise(function (b, d) {
            var c = new XMLHttpRequest;
            c.open("GET", a, !0);
            c.responseType = "arraybuffer";
            c.onload = function () {
                audioCtx$$module$mixer.decodeAudioData(c.response, function (c) {
                    logerr$$module$mixer("url: " + a + ", duration: " + c.duration.toFixed(3) + " seconds");
                    $("#loadmsg").append("<br>url: " + a + ", duration: " + c.duration.toFixed(3) + " seconds");
                    b(c)
                }, function (a) {
                    d("decode audio error or file missing")
                })
            };
            c.onerror = function (a) {
                d("XHR read error")
            };
            c.send()
        }))
    })
}

function mkAudBuffers$$module$mixer() {
    var a, b, c, d, e;
    return $jscomp.asyncExecutePromiseGeneratorProgram(function (f) {
        switch (f.nextAddress) {
            case 1:
                a = duration$$module$mixer = 0;
            case 2:
                if (!(a < urls$$module$mixer.length)) {
                    f.jumpTo(4);
                    break
                }
                f.setCatchFinallyBlocks(5);
                b = audbuf$$module$mixer;
                c = a;
                return f.yield(readAudio$$module$mixer(urls$$module$mixer[a]), 7);
            case 7:
                b[c] = f.yieldResult;
                d = audbuf$$module$mixer[a].duration;
                d > duration$$module$mixer && (duration$$module$mixer = d);
                f.leaveTryBlock(3);
                break;
            case 5:
                return e =
                    f.enterCatchBlock(), logerr$$module$mixer(e), f.return(0);
            case 3:
                ++a;
                f.jumpTo(2);
                break;
            case 4:
                return f.return(1)
        }
    })
}

function startstop$$module$mixer(a) {
    for (var b = 0; b < urls$$module$mixer.length; ++b)
        if (playing$$module$mixer) audnode$$module$mixer[b].stop(), audnode$$module$mixer[b].disconnect();
        else {
            var c = audioCtx$$module$mixer.createBufferSource();
            c.buffer = audbuf$$module$mixer[b];
            c.connect(trackMute$$module$mixer[b]);
            c.start(0, a);
            audnode$$module$mixer[b] = c
        } playing$$module$mixer ? (playing$$module$mixer = 0, playbtn$$module$mixer.value = "play", playPos$$module$mixer = audioCtx$$module$mixer.currentTime - startTime$$module$mixer,
            cancelAnimationFrame(animFrame$$module$mixer)) : (playing$$module$mixer = 1, playbtn$$module$mixer.value = "pause", startTime$$module$mixer = audioCtx$$module$mixer.currentTime - a, peakMeter$$module$mixer())
}

function peakMeter$$module$mixer() {
    analyser$$module$mixer.getFloatTimeDomainData(anaData$$module$mixer);
    for (var a = $jscomp.makeIterator(anaData$$module$mixer), b = a.next(); !b.done; b = a.next()) b = b.value, 0 > b && (b = -b), b > vumax$$module$mixer && (vumax$$module$mixer = b);
    playPos$$module$mixer = audioCtx$$module$mixer.currentTime - startTime$$module$mixer;
    nframes$$module$mixer += 1;
    playing$$module$mixer && (animFrame$$module$mixer = requestAnimationFrame(peakMeter$$module$mixer));
    tick$$module$synpdf(nframes$$module$mixer);
    0 == nframes$$module$mixer % 4 && (vuMeter$$module$mixer.value = vumax$$module$mixer, vumax$$module$mixer = 0, posElm$$module$mixer.innerHTML = playPos$$module$mixer.toFixed(1), progressElm$$module$mixer.value = playPos$$module$mixer / duration$$module$mixer)
}

function setButtons$$module$mixer() {
    for (var a = 0; a < tracksOn$$module$mixer.length; ++a) {
        var b = document.getElementById("mute" + a);
        b.style.background = tracksOn$$module$mixer[a] ? "" : "red";
        trackMute$$module$mixer[a].gain.value = tracksOn$$module$mixer[a] ? 1 : 0;
        b = document.getElementById("solo" + a);
        b.style.background = a == soloTrk$$module$mixer ? "lightgreen" : ""
    }
}

function mute$$module$mixer(a) {
    a = 1 * a.target.id.replace("mute", "");
    tracksOn$$module$mixer[a] = 1 == tracksOn$$module$mixer[a] ? 0 : 1;
    soloTrk$$module$mixer == a && (soloTrk$$module$mixer = -1);
    setButtons$$module$mixer()
}

function solo$$module$mixer(a) {
    var b = 1 * a.target.id.replace("solo", "");
    b == soloTrk$$module$mixer ? (tracksOn$$module$mixer = tracksOnPrev$$module$mixer.slice(), tracksOnPrev$$module$mixer = null, soloTrk$$module$mixer = -1) : (tracksOnPrev$$module$mixer || (tracksOnPrev$$module$mixer = tracksOn$$module$mixer.slice()), tracksOn$$module$mixer = tracksOn$$module$mixer.map(function (a, d) {
        return d == b ? 1 : 0
    }), soloTrk$$module$mixer = b);
    setButtons$$module$mixer()
}

function setvol$$module$mixer(a) {
    a = 1 * a.target.id.replace("vol", "");
    var b = document.getElementById("vol" + a);
    trackGain$$module$mixer[a].gain.value = Math.pow(100, (1 * b.value - 50) / 166)
}

function setmstr$$module$mixer() {
    var a = document.getElementById("mstr");
    masterGain$$module$mixer.gain.value = Math.pow(100, (1 * a.value - 50) / 166)
}

function mutemstr$$module$mixer() {
    var a = document.getElementById("mute5");
    "red" == a.style.background ? (a.style.background = "", setmstr$$module$mixer()) : (a.style.background = "red", masterGain$$module$mixer.gain.value = 0)
}

function setpan$$module$mixer(a) {
    a = 1 * a.target.id.replace("pan", "");
    var b = (1 * document.getElementById("pan" + a).value - 50) / 50;
    trackPan$$module$mixer[a].pan.value = b
}

function setTrkNames$$module$mixer(a) {
    for (var b = urls$$module$mixer.map(function (a) {
        return a.split("/").pop().split(".")[0]
    }), c = document.getElementById("buttons"), d = 0; d < b.length; ++d) {
        var e = "hrz" == a || "left" == a ? trkhrz$$module$mixer : trkvrt$$module$mixer;
        e = e.replace("XXX", "<b>" + b[d] + "</b>").replace(/YYY/g, d);
        c.insertAdjacentHTML("beforeend", e)
    }
    "hrz" == a || "left" == a ? c.insertAdjacentHTML("beforeend", msthrz$$module$mixer + posblk$$module$mixer) : c.insertAdjacentHTML("beforeend", mstvrt$$module$mixer + posblk$$module$mixer);
    tracksOn$$module$mixer = b.map(function (a) {
        return 1
    });
    "left" == a && (document.body.style["flex-direction"] = "row", c.style["flex-direction"] = "column");
    media_file$$module$synpdf && (document.querySelector(".posblk").style.display = "none")
}

function setTrkHandlers$$module$mixer() {
    playbtn$$module$mixer = document.getElementById("play");
    playbtn$$module$mixer.disabled = "true";
    playbtn$$module$mixer.addEventListener("click", function (a) {
        return keyDown$$module$synpdf({
            key: " "
        })
    });
    vuMeter$$module$mixer = document.getElementById("vu");
    posElm$$module$mixer = document.getElementById("pos");
    posElm$$module$mixer.innerHTML = "0";
    progressElm$$module$mixer = document.getElementById("pro2");
    progressElm$$module$mixer.value = 0;
    progressElm$$module$mixer.addEventListener("input",
        function (a) {
            playing$$module$mixer && (wasplaying$$module$mixer = 1, startstop$$module$mixer(0));
            playPos$$module$mixer = a = duration$$module$mixer * progressElm$$module$mixer.value;
            posElm$$module$mixer.innerHTML = a.toFixed(1);
            tick$$module$synpdf()
        });
    progressElm$$module$mixer.addEventListener("change", function (a) {
        wasplaying$$module$mixer && startstop$$module$mixer(playPos$$module$mixer);
        wasplaying$$module$mixer = 0;
        progressElm$$module$mixer.blur()
    });
    for (var a = 0; a < urls$$module$mixer.length; ++a) {
        var b = document.getElementById("mute" +
            a);
        b.addEventListener("click", function (a) {
            return mute$$module$mixer(a)
        });
        b = document.getElementById("solo" + a);
        b.addEventListener("click", function (a) {
            return solo$$module$mixer(a)
        });
        b = document.getElementById("vol" + a);
        b.addEventListener("input", function (a) {
            return setvol$$module$mixer(a)
        });
        b = document.getElementById("pan" + a);
        b.addEventListener("input", function (a) {
            return setpan$$module$mixer(a)
        })
    }
    b = document.getElementById("mstr");
    b.addEventListener("input", function (a) {
        return setmstr$$module$mixer()
    });
    (b =
        document.getElementById("mute5")) && b.addEventListener("click", function (a) {
            return mutemstr$$module$mixer()
        })
}

function setTrkOrient$$module$mixer(a) {
    var b = playbtn$$module$mixer.value;
    document.getElementById("buttons").replaceChildren();
    var c = document.querySelector(".msthrz");
    c && c.remove();
    setTrkNames$$module$mixer(a);
    setTrkHandlers$$module$mixer();
    playbtn$$module$mixer.disabled = "";
    playbtn$$module$mixer.value = b
}

function initMixer$$module$mixer(a, b) {
    var c, d, e;
    return $jscomp.asyncExecutePromiseGeneratorProgram(function (f) {
        if (1 == f.nextAddress) {
            urls$$module$mixer = a;
            c = document.querySelector("style");
            c.insertAdjacentHTML("beforeend", CSSmixer$$module$mixer);
            setTrkNames$$module$mixer(b);
            setTrkHandlers$$module$mixer();
            d = window.AudioContext || window.webkitAudioContext;
            (audioCtx$$module$mixer = void 0 != d ? new d({
                sampleRate: sampleRate$$module$mixer
            }) : null) || alert("Your browser does not support the Web Audio API");
            analyser$$module$mixer =
                audioCtx$$module$mixer.createAnalyser();
            analyser$$module$mixer.fftSize = fft_size$$module$mixer;
            masterGain$$module$mixer = audioCtx$$module$mixer.createGain();
            masterGain$$module$mixer.gain.value = 1;
            masterGain$$module$mixer.connect(analyser$$module$mixer);
            masterGain$$module$mixer.connect(audioCtx$$module$mixer.destination);
            for (e = 0; e < urls$$module$mixer.length; ++e) trackMute$$module$mixer[e] = audioCtx$$module$mixer.createGain(), trackGain$$module$mixer[e] = audioCtx$$module$mixer.createGain(), trackPan$$module$mixer[e] =
                audioCtx$$module$mixer.createStereoPanner(), trackMute$$module$mixer[e].connect(trackGain$$module$mixer[e]), trackGain$$module$mixer[e].connect(trackPan$$module$mixer[e]), trackPan$$module$mixer[e].connect(masterGain$$module$mixer);
            $("#loadmsg").html("Loading audio files");
            $("#loadmsg").css({
                display: "block"
            });
            $("#noklik").css({
                display: "block"
            });
            return f.yield(mkAudBuffers$$module$mixer(a), 2)
        }
        $("#loadmsg").css({
            display: "none"
        });
        $("#noklik").css("display", "none");
        playbtn$$module$mixer = document.getElementById("play");
        playbtn$$module$mixer.disabled = "";
        f.jumpToEnd()
    })
}
var mixplayer$$module$mixer = {
    get currentTime() {
        return playPos$$module$mixer
    },
    set currentTime(a) {
        playing$$module$mixer && (startstop$$module$mixer(0), startstop$$module$mixer(a));
        playPos$$module$mixer = a;
        posElm$$module$mixer.innerHTML = a.toFixed(1);
        progressElm$$module$mixer.value = a / duration$$module$mixer
    },
    get paused() {
        return !playing$$module$mixer
    },
    init: function (a, b, c) {
        return initMixer$$module$mixer(a, b, c)
    },
    setTrkOrient: function (a) {
        return setTrkOrient$$module$mixer(a)
    },
    play: function () {
        playing$$module$mixer ||
            startstop$$module$mixer(playPos$$module$mixer)
    },
    pause: function () {
        playing$$module$mixer && startstop$$module$mixer(0)
    }
},
    module$mixer = {
        mixplayer: mixplayer$$module$mixer
    };
var msc_VERSION$$module$synpdf = 182,
    opt$$module$synpdf, msc_credits$$module$synpdf, times_arr$$module$synpdf, offset_js$$module$synpdf, pdf_file$$module$synpdf, media_file$$module$synpdf, pdf_data$$module$synpdf, jpg_data$$module$synpdf, tix_lb$$module$synpdf, annots$$module$synpdf, lpRec$$module$synpdf, metric_arr$$module$synpdf, play_list$$module$synpdf, adv_settings$$module$synpdf, msc_tracks$$module$synpdf, media_dir$$module$synpdf, pdfDoc$$module$synpdf, pdfData$$module$synpdf, jpgData$$module$synpdf, nPage$$module$synpdf =
        1,
    Cs$$module$synpdf = [],
    times$$module$synpdf, tixlb$$module$synpdf, lbtix$$module$synpdf, ybplayer$$module$synpdf, yubchk$$module$synpdf = 0,
    pbrates$$module$synpdf = [],
    yubsyncSpeedBridgeOrigin$$module$synpdf = "",
    yubsyncMaxSpeed$$module$synpdf = 2,
    yubsyncBridgeClock$$module$synpdf = null,
    bodyWidth$$module$synpdf, opt_url$$module$synpdf = {},
    offset$$module$synpdf = 0,
    rendering$$module$synpdf = 0,
    doresize$$module$synpdf = 0,
    resizeTimer$$module$synpdf = -1,
    gFac$$module$synpdf, mediaFnm$$module$synpdf, pdfFnm$$module$synpdf, scoreFnm$$module$synpdf, tixlb_score$$module$synpdf,
    annot_fontpx$$module$synpdf = 32,
    touch_tb$$module$synpdf,
    touch_moved$$module$synpdf = 0,
    touchDev$$module$synpdf = void 0,
    m1_timer$$module$synpdf, spatium$$module$synpdf, deMaten$$module$synpdf = [],
    deTijden$$module$synpdf = [],
    demix$$module$synpdf, detix$$module$synpdf, lastSynced$$module$synpdf = -1,
    deMetriek$$module$synpdf = [],
    repMaten$$module$synpdf = [],
    witArr$$module$synpdf = [],
    hasSmooth$$module$synpdf, deNot$$module$synpdf, playLstIx$$module$synpdf = 0,
    pageStfIx$$module$synpdf = [],
    fullmenu$$module$synpdf, pageNumChanged$$module$synpdf, adv_parms$$module$synpdf = {},
    xcurprev$$module$synpdf = -1,
    ycurprev$$module$synpdf = -1,
    hasMixer$$module$synpdf = 0,
    dummyPlayer$$module$synpdf = new DummyPlayer$$module$synpdf,
    TOFF$$module$synpdf = .01,
    elmed$$module$synpdf, msc_wz$$module$synpdf, doReadPdf$$module$synpdf, skipn$$module$synpdf, sok$$module$synpdf = null,
    onYouTubeAPIContinue$$module$synpdf,

    //default options for page reading//
    opt_default$$module$synpdf = {
        speed: 1,
        no_menu: 0,
        btns: 1,
        spdctl: 1,
        cropx: 0,
        drmpl: .4,
        pagewd: 1E3,
        synbox: 0,
        wpdf: 0,
        lncsr: 0,
        nomed: 0,
        noplyr: 0,
        nodash: 0,
        skipn: 0,
        drmpl2: 0.1,
        seln: 0,
        delay: 0,
        ipaddr: "",
        mstr: 0,
        bpmsr: "4-20-1",
        loop: 0,
        annot: 0,
        zwgrens: .7,
        voorna: .9,
        mtdrmpl: .8,
        dx: 5,
        fscr: 0,
        pagenum: 1,
        playbtn: 0,
        mmin: "",
        fixwd: 1E3,
        lastSynced: -2,
        eerst: 0,
        sysprf: 0,
        onestf: 0
    },
    //advanced options for identifying measures//
    adv_names$$module$synpdf = {
        drmpl: 1,
        drmpl2: 1,
        skipn: 1,
        seln: 1,
        eerst: 1,
        sysprf: 1,
        onestf: 1,
        zwgrens: 1,
        voorna: 1,
        mtdrmpl: 1,
        dx: 1,
        fixwd: 1
    };
window.onYouTubeIframeAPIReady = yubApiReady$$module$synpdf;

function initPreload$$module$synpdf() {
    //sets options to default//
    opt$$module$synpdf = opt_default$$module$synpdf;
    // Hiding yubuse here since set visible on document ready
    //$("#yubuse").prop("checked", true);
    // Removed line hiding yvdlbl and vidyub here, will handle visibility in medbtnSwitch
    //$("#yvdlbl, #vidyub").css("display", "none");
    msc_credits$$module$synpdf = void 0;
    $("#credits").html("");
    adv_settings$$module$synpdf = metric_arr$$module$synpdf = pdf_data$$module$synpdf = tix_lb$$module$synpdf = offset_js$$module$synpdf = times_arr$$module$synpdf = void 0;
    $("#buttons").css("height", "");
    pdf_file$$module$synpdf = media_file$$module$synpdf = pdfFnm$$module$synpdf = mediaFnm$$module$synpdf =
        "";
    yubchk$$module$synpdf = 0;
    elmed$$module$synpdf = null;
    annots$$module$synpdf = [];
    initLoopRec$$module$synpdf();
    deMetriek$$module$synpdf[0] = opt$$module$synpdf.pagewd
}

function initGlobals$$module$synpdf() {
    offset$$module$synpdf = 0;
    gFac$$module$synpdf = .1;
    pdfDoc$$module$synpdf = {};
    jpgData$$module$synpdf = pdfData$$module$synpdf = null;
    (deTijden$$module$synpdf = times_arr$$module$synpdf ? times_arr$$module$synpdf : []) && deTijden$$module$synpdf.length && deTijden$$module$synpdf[0].length && (deTijden$$module$synpdf = deTijden$$module$synpdf.reduce(function (a, b) {
        return a.concat(b.slice(1))
    }), deTijden$$module$synpdf = deTijden$$module$synpdf.map(function (a, b) {
        return {
            t: a,
            mix: b
        }
    }));
    detix$$module$synpdf =
        0;
    lastSynced$$module$synpdf = -2 == opt$$module$synpdf.lastSynced ? deTijden$$module$synpdf.length - 1 : opt$$module$synpdf.lastSynced;
    doReadPdf$$module$synpdf = 0;
    repMaten$$module$synpdf = []
}

function initLoopRec$$module$synpdf() {
    lpRec$$module$synpdf = {
        loopBtn: 1,
        loopStart: 0,
        loopEnd: 7200
    }
}

function Wijzer$$module$synpdf(a, b, c, d) {
    this.width = b.width;
    this.$cvs = $(b);
    $("#notation canvas").each(function () { this.width = 0; this.height = 0; });
    $("#notation").empty();
    deNot$$module$synpdf.style.removeProperty('--score-tail-space');
    this.atag = $('<div id="atag" style="display:none; position:absolute; color:red; margin-top:-1.5em; font-size:1.5em;"></div>');
    $("#notation").append(this.atag);
    this.btag = $('<div id="btag" style="display:none; position:absolute; color:red; margin-top:-1.5em; font-size:1.5em;"></div>');
    $("#notation").append(this.btag);
    b = $('<div id="rollijn" class="dashed"></div>');
    $("#notation").append(b);
    this.maatloper = $('<div class="demaat" style="background:#00d4ff; opacity:0.2; left:0px; top:0px; width:0px; height:0px"></div>');
    $("#notation").append(this.maatloper);
    this.times = a;
    this.tixlb = tixlb$$module$synpdf;
    this.cursorTime = 0;
    this.time_ix = d;
    var e = this;
    setTimeout(function () {
        e.setOffsetX.call(e)
    }, 0);
    this.line = c;
    this.repcnt = this.msre = 1;
    this.tmargin = this.lastTix = this.lastSync = 0;
    this.setTmargin();
    this.sinfo = $("#sync_info");
    this.paused = !0
}
Wijzer$$module$synpdf.prototype.drawRepTokens = function () {
    var player = this,
        colors = ["#1d4ed8", "#b91c1c", "#15803d", "#7e22ce", "#b45309"];
    function a(a, b, c, role, pairIndex) {
        var d = b[0],
            f = colors[pairIndex % colors.length];
        b = c[a] || 1;
        c[a] = b + 1;
        a = deMaten$$module$synpdf[a];
        d = a.x + d * a.w;
        var number = pairIndex + 1,
            labelText = "Jump " + number + "\n" + role + " here",
            selected = player.selectedRepeat && player.selectedRepeat.index === pairIndex && player.selectedRepeat.role === role,
            e = $('<div class="reptkn"></div>'),
            label = $('<button type="button" class="reptkn-label"></button>').text(labelText);
        label.attr({ "aria-label": "Jump " + number + ", " + role.toLowerCase() + " here", "aria-expanded": String(!!selected) });
        label.on("click", function (event) {
            event.preventDefault();
            event.stopPropagation();
            player.selectedRepeat = selected ? null : { index: pairIndex, role: role };
            player.drawRepTokens();
            if (!selected && event.detail === 0) {
                var removeButton = $("#notation .reptkn-selected .reptkn-delete").get(0);
                removeButton && removeButton.focus();
            }
        });
        e.append(label);
        if (selected) {
            e.addClass("reptkn-selected");
            var remove = $('<button type="button" class="reptkn-delete" aria-label="Delete Jump ' + number + '">×</button>');
            remove.on("click", function (event) {
                event.preventDefault();
                event.stopPropagation();
                player.removeRepeat(pairIndex);
            });
            e.append(remove);
        }
        e.css({
            top: a.y - 40 * b,
            left: d,
            transform: 'translateX(-50%)',
            position: "absolute",
            color: f
        });
        $("#notation").append(e)
    }
    var b = [],
        c = [];
    $(".reptkn").remove();
    $("#notation").off("mousedown.yubsync-jump").on("mousedown.yubsync-jump", function (event) {
        if ($(event.target).closest(".reptkn").length || !player.selectedRepeat) return;
        player.selectedRepeat = null;
        player.drawRepTokens();
    });
    repMaten$$module$synpdf.forEach(function (d, i) {
        a(d.jmp, d.tkj, b, "From", i);
        void 0 != d.dst && a(d.dst, d.tkd, c, "To", i)
    });
    $(".reptkn").toggle(!!opt$$module$synpdf.synbox)
};
Wijzer$$module$synpdf.prototype.removeRepeat = function (index) {
    if (!Number.isInteger(index) || index < 0 || index >= repMaten$$module$synpdf.length) return false;
    repMaten$$module$synpdf.splice(index, 1);
    if (this.selectedRepeat) {
        if (this.selectedRepeat.index === index) this.selectedRepeat = null;
        else if (this.selectedRepeat.index > index) this.selectedRepeat.index--;
    }
    this.drawRepTokens();
    window.YubSyncProgress?.save();
    return true;
};
Wijzer$$module$synpdf.prototype.setRepeat = function (a) {
    var b = repMaten$$module$synpdf[repMaten$$module$synpdf.length - 1];
    b && void 0 == b.dst ? (b.dst = a, b.tkd = [0, "red", "Jump " + repMaten$$module$synpdf.length + " - To", repMaten$$module$synpdf.length]) : (b = {}, repMaten$$module$synpdf.push(b), b.jmp = a, b.tkj = [.75, "blue", "Jump " + repMaten$$module$synpdf.length + " - From", repMaten$$module$synpdf.length]);
    this.selectedRepeat = null;
    this.drawRepTokens();
    window.YubSyncProgress?.save()
};
Wijzer$$module$synpdf.prototype.setOffsetX = function () {
    var a = this.xoffset || 0;
    this.xoffset = this.$cvs.offset().left;
    0 <= this.cursorTime && this.time2x(this.cursorTime);
    if (1 < lpRec$$module$synpdf.loopBtn) {
        a -= this.xoffset;
        var b = this.atag.offset().left - a;
        this.atag.css("left", b);
        b = this.btag.offset().left - a;
        this.btag.css("left", b)
    }
    this.draw_annots(opt$$module$synpdf.annot);
    this.drawRepTokens()
};
Wijzer$$module$synpdf.prototype.time2x = function (a) {
    var b, c;
    this.cursorTime = a;
    for (b = deTijden$$module$synpdf.length - 1; 0 <= b; --b) {
        var d = deTijden$$module$synpdf[b];
        if (!(d.t > a)) {
            demix$$module$synpdf = d.mix;
            detix$$module$synpdf = b;
            if (!opt$$module$synpdf.synbox && detix$$module$synpdf == deTijden$$module$synpdf.length - 1 && !m1_timer$$module$synpdf) {
                pauseer$$module$synpdf();
                msc_wz$$module$synpdf.goMsre(1, {});
                $("body").trigger("play_end");
                break
            }
            if (c = deMaten$$module$synpdf[demix$$module$synpdf]) {
                opt$$module$synpdf.lncsr &&
                    b < deTijden$$module$synpdf.length - 1 ? (b = deTijden$$module$synpdf[b + 1], a = c.x + c.w * (a - d.t) / (b.t - d.t), d = 6) : (a = c.x, d = c.w);
                const systemY = c.scrollY ?? c.y;
                if (a == xcurprev$$module$synpdf && systemY == ycurprev$$module$synpdf) break;
                xcurprev$$module$synpdf = a;
                //Removing from simple UI version
                // document.getElementById('detix-box').innerHTML = `<h3>detix: ${detix$$module$synpdf}</h3>`;
                // document.getElementById('demix-box').innerHTML = `<h3>demix: ${demix$$module$synpdf}</h3>`;
                b = this.maatloper[0].style;
                b.left = a + "px";
                b.top = c.y + "px";
                b.width = d + "px";
                b.height = c.h + "px";
                if (systemY != ycurprev$$module$synpdf) {
                    doeRol$$module$synpdf(systemScrollTarget$$module$synpdf(c, this.tmargin), 0);
                }
                ycurprev$$module$synpdf = systemY;
                this.showSyncInfo();
                break
            }
        }
    }
};
Wijzer$$module$synpdf.prototype.drawTags = function () {
    var a = this.width;
    var b = opt$$module$synpdf.cropx;
    for (var c in {
        atag: 1,
        btag: 1
    })
        if (c in lpRec$$module$synpdf) {
            var d = lpRec$$module$synpdf[c];
            var e = (2 * b + a) / (2 * d.c + d.w);
            e = (d.x + d.c) * e - b;
            d = d.y * a / d.w;
            this[c].css("left", e.toFixed(2) + "px");
            this[c].css("top", d.toFixed(2) + "px").text("atag" == c ? "<" : ">")
        }
};
Wijzer$$module$synpdf.prototype.doLoopTag = function (a, b, c, d, e, f) {
    function g(g, h, m) {
        opt$$module$synpdf.lncsr || (lpRec$$module$synpdf.loopStart == d + TOFF$$module$synpdf && (g = "btag", m = "loopEnd"), lpRec$$module$synpdf.loopEnd == e - TOFF$$module$synpdf && (g = "atag", m = "loopStart"), "loopStart" == m ? (a = f.x1, c = d + TOFF$$module$synpdf) : (a = f.x2, c = e - TOFF$$module$synpdf));
        lpRec$$module$synpdf[g] = {
            x: Math.floor(a),
            y: Math.floor(b),
            w: p.width,
            c: opt$$module$synpdf.cropx
        };
        lpRec$$module$synpdf.loopBtn = h;
        lpRec$$module$synpdf[m] = Math.round(100 *
            c) / 100;
        p.drawTags()
    }
    var p = this;
    switch (lpRec$$module$synpdf.loopBtn) {
        case 1:
            g("atag", 2, "loopStart");
            break;
        case 2:
            c > lpRec$$module$synpdf.loopStart && g("btag", 3, "loopEnd");
            break;
        case 3:
            var m = Math.abs(lpRec$$module$synpdf.loopStart - c);
            var n = Math.abs(lpRec$$module$synpdf.loopEnd - c);
            m < n ? g("atag", 3, "loopStart") : g("btag", 3, "loopEnd")
    }
};
Wijzer$$module$synpdf.prototype.x2time = function (a, b, c, isNavigation) {
    let continuation, wrappedIndex = -1;
    if (!isNavigation) {
        // A continuation can sit below the box that owns its timing.
        wrappedIndex = deMaten$$module$synpdf.findIndex(measure => {
            continuation = measure.linkedBoxes?.find(box =>
                a >= box.x && a <= box.x + box.w && b >= box.y && b <= box.y + box.h);
            return !!continuation;
        });
    }
    for (var d = Math.max(0, wrappedIndex); d < deMaten$$module$synpdf.length; ++d) {
        var e = continuation || deMaten$$module$synpdf[d];
        if (!(b > e.y + e.h || a > e.x + e.w)) {
            if (a < e.x) {
                keyDown$$module$synpdf({
                    key: " "
                });
                break
            }
            if (opt$$module$synpdf.synbox) {
                if (c) {
                    this.setRepeat(d);
                    break
                }
                if (!msc_wz$$module$synpdf.paused && !isNavigation) {
                    this.keySync(0);
                    break
                }
            }
            for (b = 0; b < deTijden$$module$synpdf.length; ++b)
                if (d == deTijden$$module$synpdf[b].mix) {
                    d = deTijden$$module$synpdf[b].t;
                    var f = b < deTijden$$module$synpdf.length - 1 ? deTijden$$module$synpdf[b +
                        1].t : d + 2;
                    b = d + (f - d) * (a - e.x) / e.w;
                    c ? opt$$module$synpdf.loop && this.doLoopTag(a, e.y, b, d, f, {
                        x1: e.x,
                        x2: e.x + e.w
                    }) : (b = (opt$$module$synpdf.lncsr ? b : d + TOFF$$module$synpdf) + offset$$module$synpdf, playPause2$$module$synpdf(!1, b));
                    break
                } break
        }
    }
};
Wijzer$$module$synpdf.prototype.keySync = function (keyType) {
    if (window.YubSyncLiveEdit?.busy) return;
    if (window.YubSyncTutorial?.beforeStamp(keyType) === false) return;
    if (opt$$module$synpdf.synbox) {
        let currentTime = (yubchk$$module$synpdf ? (typeof getYouTubeCurrentTime$$module$synpdf === "function" ? getYouTubeCurrentTime$$module$synpdf() : elmed$$module$synpdf.getCurrentTime()) : elmed$$module$synpdf.currentTime) - offset$$module$synpdf - .2;
        currentTime = Math.round(1E3 * currentTime) / 1E3;
        var detix = detix$$module$synpdf + 1;
        var demix = demix$$module$synpdf + 1;
        if (void 0 == deTijden$$module$synpdf[detix]) {
            if (deTijden$$module$synpdf[detix$$module$synpdf] && .2 > currentTime - deTijden$$module$synpdf[detix$$module$synpdf].t) {
                alert("you pressed B less then 0.2 secs after the previous bar line");
                return
            }
            deTijden$$module$synpdf[detix] = {};
            lastSynced$$module$synpdf = detix;
        } else {
            // B is for setting start of next measure
            if (keyType === 'b') {
                detix = detix$$module$synpdf + 1;
                demix = demix$$module$synpdf + 1;
            }
            // C is for resetting start of current measure. Following measure must already be set for this to work.
            if (keyType === 'c') {
                detix = detix$$module$synpdf;
                demix = demix$$module$synpdf;
            }
        }
        0 == detix && (offset$$module$synpdf = currentTime, currentTime -= offset$$module$synpdf);
        var pendingRepeat = repMaten$$module$synpdf.find(function (repeat) {
            return void 0 != repeat.dst && !Number.isInteger(repeat.consumedAt)
        });
        pendingRepeat && pendingRepeat.jmp == demix$$module$synpdf &&
            (demix = pendingRepeat.dst, pendingRepeat.consumedAt = detix, this.drawRepTokens());
        const complete = demix === deMaten$$module$synpdf.length - 1;
        if (this.paused && !complete) keyDown$$module$synpdf({ key: " " });
        deTijden$$module$synpdf[detix].t = currentTime;
        deTijden$$module$synpdf[detix].mix = demix;
        this.time2x(currentTime);
        if (complete) {
            opt$$module$synpdf.synbox = 0;
            syncChk$$module$synpdf();
            $("#synbox").prop("checked", false);
            playPause2$$module$synpdf(false, TOFF$$module$synpdf + offset$$module$synpdf);
            // Pause after seeking, even if YouTube still reports ended or buffering.
            if (yubchk$$module$synpdf) elmed$$module$synpdf.pauseVideo();
            else pauseer$$module$synpdf();
            setPauseState$$module$synpdf(true);
        }
        // Save synchronously after every timestamp, including clicks and the
        // superuser Down Arrow shortcut; keyup/unload may never arrive.
        window.YubSyncProgress?.save();
        window.YubSyncGuidance?.update();
    }
};
Wijzer$$module$synpdf.prototype.endSyncHere = function () {
    const point = deTijden$$module$synpdf[detix$$module$synpdf];
    if (!opt$$module$synpdf.synbox || window.YubSyncLiveEdit?.busy ||
        !point || detix$$module$synpdf > lastSynced$$module$synpdf ||
        point.mix >= deMaten$$module$synpdf.length - 1) return false;
    if (point.t >= 9999) {
        alert('This measure starts at or after 9999 seconds, so the closing timestamp cannot be placed after it.');
        return false;
    }
    if (!window.confirm(`Ending before the end of the score is unusual. Are you sure you want to end the sync at measure ${point.mix + 1}?\n\nThis highlighted measure will be the last synced measure. All later timings will be removed, and later measures will not be added automatically.`)) return false;

    pauseer$$module$synpdf();
    this.paused = true;
    deTijden$$module$synpdf.splice(detix$$module$synpdf + 1);
    // Use the score's existing stop marker, without advancing to another measure.
    // Keep an explicit flag so rendering never fills the excluded measures.
    deTijden$$module$synpdf.push({ t: 9999, mix: deMaten$$module$synpdf.length - 1, end: true });
    lastSynced$$module$synpdf = deTijden$$module$synpdf.length - 1;
    repMaten$$module$synpdf.forEach(function (repeat) {
        if (Number.isInteger(repeat.consumedAt) && repeat.consumedAt > detix$$module$synpdf) delete repeat.consumedAt;
    });
    msc_wz$$module$synpdf.selectedRepeat = null;
    opt$$module$synpdf.synbox = 0;
    $("#synbox").prop("checked", false);
    syncChk$$module$synpdf();
    this.showSyncInfo();
    window.YubSyncProgress?.save();
    window.YubSyncGuidance?.update();
    return true;
};
Wijzer$$module$synpdf.prototype.goMsre = function (forward, event) {
    if (!deTijden$$module$synpdf.length || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
    event.preventDefault && event.preventDefault();
    let last = deTijden$$module$synpdf.length - 1;
    if (Number.isInteger(lastSynced$$module$synpdf) && lastSynced$$module$synpdf >= 0) {
        last = Math.min(last, lastSynced$$module$synpdf);
    }
    if (deTijden$$module$synpdf[last].end || deTijden$$module$synpdf[last].mix === deMaten$$module$synpdf.length - 1) last--;
    if (forward && detix$$module$synpdf >= last) return;
    detix$$module$synpdf = Math.max(0, detix$$module$synpdf + (forward ? 1 : -1));
    playPause2$$module$synpdf(!1, deTijden$$module$synpdf[detix$$module$synpdf].t + TOFF$$module$synpdf + offset$$module$synpdf);
};
Wijzer$$module$synpdf.prototype.goUpDown = function (a, b, c) {
    if (b && opt$$module$synpdf.advncd) c = 1 * opt$$module$synpdf.pagenum, opt$$module$synpdf.pagenum = a ? c + 1 : c - 1, setPagenum$$module$synpdf(c);
    else {
        var d = {},
            e;
        if (!(c.altKey || c.ctrlKey || c.shiftKey || c.metaKey)) {
            c.preventDefault && c.preventDefault();
            deMaten$$module$synpdf.forEach(function (a) {
                return d[a.y + a.h] = 1
            });
            d = Object.keys(d).sort(function (a, b) {
                return a - b
            });
            var f = deMaten$$module$synpdf[demix$$module$synpdf];
            if (!f) return;
            c = f.x + f.w / 2;
            for (e = 0; d[e] < f.y;) e += 1;
            if (b) {
                for (b =
                    0; b <= pageStfIx$$module$synpdf.length && e >= pageStfIx$$module$synpdf[b]; ++b);
                a ? b == pageStfIx$$module$synpdf.length && (b = 0) : (b -= 2, 0 > b && (b = pageStfIx$$module$synpdf.length - 1));
                a = d[pageStfIx$$module$synpdf[b]] - 5
            } else a ? (a = d[e + 1] - 5, e == d.length - 1 && (a = d[0] - 5)) : (0 == e && (e = d.length), a = d[e - 1]);
            // Row/page navigation must never take the click-to-record path.
            this.x2time(c, a, !1, true)
        }
    }
};
Wijzer$$module$synpdf.prototype.showSyncInfo = function () {
    const point = deTijden$$module$synpdf[detix$$module$synpdf];
    const next = deTijden$$module$synpdf[detix$$module$synpdf + 1];
    const duration = point && next ? `${(next.t - point.t).toFixed(3)} s` : '—';
    this.sinfo.html((point ? `Measure ${point.mix + 1}` : 'Ready') + '<br>' +
        (next?.end ? 'Final measure' : `<span title="Measure duration">${duration}</span>`));
    window.YubSyncGuidance?.update();
};
Wijzer$$module$synpdf.prototype.changeTimesKeyb = function (a) {
    if (detix$$module$synpdf >= 0 && detix$$module$synpdf < lastSynced$$module$synpdf &&
        detix$$module$synpdf < deTijden$$module$synpdf.length - 1) {
        var b = deTijden$$module$synpdf[detix$$module$synpdf + 1];
        if (b.end) return;
        b.t += a;
        b.t = Math.round(1E3 * b.t) / 1E3
        window.YubSyncProgress?.save();
    }
};
Wijzer$$module$synpdf.prototype.changeOffset = function (a) {
    if (lastSynced$$module$synpdf < 0 || !deTijden$$module$synpdf.length) return;
    offset$$module$synpdf += a;
    offset$$module$synpdf = Math.round(1E3 * offset$$module$synpdf) / 1E3;
    for (var b = 1; b < deTijden$$module$synpdf.length; ++b) {
        var c = deTijden$$module$synpdf[b];
        if (c.end) continue;
        c.t -= a;
        c.t = Math.round(1E3 * c.t) / 1E3
    }
    window.YubSyncProgress?.save();
    window.YubSyncGuidance?.update();
};
Wijzer$$module$synpdf.prototype.startSync = function () {
    deTijden$$module$synpdf.splice(lastSynced$$module$synpdf + 1);
    if (deTijden$$module$synpdf.at(-1)?.end) deTijden$$module$synpdf.pop();
    lastSynced$$module$synpdf = deTijden$$module$synpdf.length - 1;
    repMaten$$module$synpdf.forEach(function (repeat) {
        if (Number.isInteger(repeat.consumedAt) && repeat.consumedAt > lastSynced$$module$synpdf) delete repeat.consumedAt;
    });
    if (-1 == lastSynced$$module$synpdf) {
        $(".demaat").css({
            width: "0px",
            x: "0px"
        });
        xcurprev$$module$synpdf = -1;
        deTijden$$module$synpdf = [];
        // An unrecorded score always starts before its first barline, even if
        // preview playback or a previous score moved the cursor elsewhere.
        detix$$module$synpdf = demix$$module$synpdf = -1;
        this.cursorTime = 0;
        ycurprev$$module$synpdf = -1;
        offset$$module$synpdf = 0;
        if (!window.YubSyncTutorial?.resetStart()) playPause2$$module$synpdf(!1, 0);
        const firstTarget = systemScrollTarget$$module$synpdf(deMaten$$module$synpdf[0], this.tmargin);
        doeRol$$module$synpdf(Math.max(0, firstTarget), 1);
    } else {
        var a = deTijden$$module$synpdf[lastSynced$$module$synpdf];
        detix$$module$synpdf = lastSynced$$module$synpdf;
        demix$$module$synpdf = a.mix;
        a.mix < deMaten$$module$synpdf.length - 1 && playPause2$$module$synpdf(!1, a.t + TOFF$$module$synpdf + offset$$module$synpdf);
    }
};
Wijzer$$module$synpdf.prototype.setTmargin = function (pointerY, preserveScroll = false) {
    if (window.YubSyncLiveEdit?.active) return;
    const measure = deMaten$$module$synpdf[demix$$module$synpdf] || deMaten$$module$synpdf[0];
    if (!measure) return;
    const scale = getPdfViewScale$$module$synpdf();
    this.tmargin = SystemAlignment.margin(deNot$$module$synpdf, measure, this.tmargin, scale, pointerY);
    const target = systemScrollTarget$$module$synpdf(measure, this.tmargin);
    cancelAnimationFrame(this.__stm_raf || 0);
    if (preserveScroll || Math.round(target * scale) === deNot$$module$synpdf.scrollTop) return;
    this.__stm_raf = requestAnimationFrame(function () {
        // Playback may have reached another system while layout settled.
        const current = deMaten$$module$synpdf[demix$$module$synpdf] || deMaten$$module$synpdf[0];
        if (current === measure) doeRol$$module$synpdf(target, 1);
    });
};

Wijzer$$module$synpdf.prototype.compCountIn = function () {
    var a = {
        time: 2.5,
        num: 4
    },
        b = opt$$module$synpdf.bpmsr.split("-").map(function (a) {
            return parseInt(a)
        });
    a.time = (deTijden$$module$synpdf[detix$$module$synpdf + 1].t - deTijden$$module$synpdf[detix$$module$synpdf].t) / b[0] / opt$$module$synpdf.speed;
    a.num = b[0];
    return a
};
Wijzer$$module$synpdf.prototype.annot = function (a, b) {
    var c = Math.floor(annot_fontpx$$module$synpdf * msc_wz$$module$synpdf.width / 1E3);
    a = Math.floor(a) - 10;
    b = Math.floor(b) - c / 2;
    annots$$module$synpdf.push({
        x: a,
        y: b,
        w: this.width,
        c: opt$$module$synpdf.cropx,
        t: "click to edit this text",
        d: 0
    });
    this.draw_annots(1)
};
Wijzer$$module$synpdf.prototype.draw_annots = function (a) {
    var b;
    $(".ant").remove();
    var c = msc_wz$$module$synpdf.width;
    var d = opt$$module$synpdf.cropx;
    var e = Math.floor(annot_fontpx$$module$synpdf * c / 1E3);
    annots$$module$synpdf = annots$$module$synpdf.filter(function (a) {
        return 0 == a.d
    });
    for (b = 0; b < annots$$module$synpdf.length; ++b) {
        var f = annots$$module$synpdf[b];
        var g = (2 * d + c) / (2 * f.c + f.w);
        g = (f.x + f.c) * g - d;
        var p = f.y * c / f.w;
        var m = $('<div class="ant"></div>');
        m.css("font-size", e + "px");
        m.css("left", g.toFixed(2) + "px");
        m.css("top", p.toFixed(2) + "px").html(f.t);
        m.css({
            position: "absolute",
            background: "none",
            "user-select": "none"
        });
        m.attr("id", "ant" + b);
        m.on(touchDev$$module$synpdf ? "touchstart" : "mousedown", annot_move$$module$synpdf);
        m.toggleClass("annmov", 1 == a);
        $("#notation").append(m)
    }
};

function DummyPlayer$$module$synpdf() {
    this.paused = !0;
    this.currentTime = 0;
    this.klok = -1;
    this.step = 200;
    this.playing = 0;
    initPbRates$$module$synpdf(.1, 2, .05)
}
DummyPlayer$$module$synpdf.prototype.pause = function () {
    this.clearKlok();
    this.paused = !0;
    this.klok = -1;
    hasMixer$$module$synpdf && setPauseState$$module$synpdf(1)
};
DummyPlayer$$module$synpdf.prototype.play = function () {
    this.paused = !1;
    if (-1 == this.klok)
        if (hasMixer$$module$synpdf) setPauseState$$module$synpdf(0);
        else {
            var a = this;
            this.setKlok(function () {
                a.currentTime += a.step / 1E3 * opt$$module$synpdf.speed;
                tick$$module$synpdf()
            }, this.step)
        }
};
DummyPlayer$$module$synpdf.prototype.setKlok = function (a, b) {
    -1 != this.klok && clearInterval(this.klok);
    this.klok = a ? setInterval(a, b) : -1;
    this.paused = !1
};
DummyPlayer$$module$synpdf.prototype.clearKlok = function () {
    -1 != this.klok && clearInterval(this.klok);
    this.klok = -1;
    this.paused = !0;
    tick$$module$synpdf()
};

function getPage$$module$synpdf(a) {
    if (deMaten$$module$synpdf[a]?.printedMeasure !== undefined) return deMaten$$module$synpdf[a].page;
    for (var b = 1, c = 0; c <= a && b < deMetriek$$module$synpdf.length;) c += deMetriek$$module$synpdf[b].bxs.reduce(function (a, b) {
        return a + b.length - 1
    }, 0), b += 1;
    return b - 1
}

function page2msr$$module$synpdf(a) {
    if (deMaten$$module$synpdf[0]?.printedMeasure !== undefined) {
        return Math.max(0, deMaten$$module$synpdf.findIndex(box => box.page === a));
    }
    var b, c = 0;
    for (b = 1; b < a; ++b) c += deMetriek$$module$synpdf[b].bxs.reduce(function (a, b) {
        return a + b.length - 1
    }, 0);
    return c

}

function schakelParms$$module$synpdf(a, b) {
    adv_parms$$module$synpdf[a] = {};
    b = adv_parms$$module$synpdf[b];
    for (var c in adv_names$$module$synpdf)
        if (adv_parms$$module$synpdf[a][c] = opt$$module$synpdf[c], b) {
            opt$$module$synpdf[c] = b[c];
            var d = document.getElementById(c);
            "checkbox" == d.type && (d.checked = opt$$module$synpdf[c]);
            "number" == d.type && (d.value = opt$$module$synpdf[c])
        }
}

function setPagenum$$module$synpdf(a) {
    1 > opt$$module$synpdf.pagenum && (opt$$module$synpdf.pagenum = pdfDoc$$module$synpdf.numPages);
    opt$$module$synpdf.pagenum > pdfDoc$$module$synpdf.numPages && (opt$$module$synpdf.pagenum = 1);
    $("#pagenum").val(opt$$module$synpdf.pagenum);
    schakelParms$$module$synpdf(a, opt$$module$synpdf.pagenum);
    elmed$$module$synpdf.currentTime = 0;
    pageNumChanged$$module$synpdf = 1;
    resizePdfSyn$$module$synpdf()
}



function toggleSystemAlignment$$module$synpdf() {
    const cursor = msc_wz$$module$synpdf;
    const measure = deMaten$$module$synpdf[demix$$module$synpdf] || deMaten$$module$synpdf[0];
    if (!cursor || !measure) return;
    SystemAlignment.cycle();

    // Keep manual scrolling on fitting systems. On tall ones, move the viewport
    // immediately without seeking or waiting for playback to change systems.
    const { height } = SystemAlignment.viewport(deNot$$module$synpdf);
    if (!height || (measure.scrollH ?? measure.h) * getPdfViewScale$$module$synpdf() <= height) return;
    cancelAnimationFrame(cursor.__stm_raf || 0);
    const target = systemScrollTarget$$module$synpdf(measure, cursor.tmargin);
    doeRol$$module$synpdf(Math.max(0, target), 1);
}

function systemScrollTarget$$module$synpdf(measure, topMargin) {
    const scroller = deNot$$module$synpdf;
    const scale = getPdfViewScale$$module$synpdf();
    const layout = SystemAlignment.position(scroller, measure, topMargin, scale);
    // At the end of a short PDF the browser can clamp even a fitting system
    // below the guide. Extend the scroll range only by the missing distance.
    const lastPage = scroller.querySelector('canvas:last-of-type');
    if (lastPage && !window.YubSyncTutorial) {
        const pageEnd = lastPage.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top
            - scroller.clientTop + scroller.scrollTop;
        const extra = Math.max(0, Math.ceil(layout.target * scale + scroller.clientHeight - pageEnd));
        scroller.style.setProperty('--score-tail-space', extra + 'px');
    }
    const guide = document.getElementById('rollijn');
    if (guide) guide.style.visibility = layout.showGuide ? 'visible' : 'hidden';
    return layout.target;
}

function doeRol$$module$synpdf(target, instant) {
    if (disableScrollingCheck === 1) return;
    const top = Math.max(0, Math.round(target * getPdfViewScale$$module$synpdf()));
    if (deNot$$module$synpdf.scrollTop === top) return;
    if (hasSmooth$$module$synpdf) {
        deNot$$module$synpdf.style["scroll-behavior"] = instant ? "auto" : "smooth";
    }
    if (instant || hasSmooth$$module$synpdf) {
        deNot$$module$synpdf.scrollTop = top;
    } else {
        $(deNot$$module$synpdf).animate({ scrollTop: top });
    }
}

function toggleScoreBtn$$module$synpdf() {
    var a = $("#pdflbl"),
        b = a.html(),
        c = $("#impbox").prop("checked");
    a.toggleClass("preimp", c);
    a.html(c ? b.replace("pdf file", "<b>import</b>") : b.replace("<b>import</b>", "pdf file"));
    c && !opt$$module$synpdf.btns && $("#btns").click()
}

function copyTiming$$module$synpdf(a, b) {
    if (0 > a.indexOf("//# This page")) alert("not a preload file");
    else {
        b && (a = arrbuf2str$$module$synpdf(b));
        a = a.replace(/\n/g, "");
        (b = a.match(/media_file = "([^"]*)";/)) && (media_file$$module$synpdf = b[1]);
        if (b = a.match(/yubvid":"([^"]*)"/)) opt$$module$synpdf.yubvid = b[1];
        (b = a.match(/offset_js = ([^;]*);/)) && (offset$$module$synpdf = offset_js$$module$synpdf = parseFloat(b[1]));
        (b = a.match(/times_arr = ([^;]*);/)) && (times$$module$synpdf = JSON.parse(b[1]));
        deTijden$$module$synpdf =
            times$$module$synpdf;
        detix$$module$synpdf = 0;
        lastSynced$$module$synpdf = deTijden$$module$synpdf.length - 1;
        msc_wz$$module$synpdf && playPause2$$module$synpdf(!1, TOFF$$module$synpdf + offset$$module$synpdf);
        $("#impbox").click().change();
        $("#wait").css("display", "none");
        media_file$$module$synpdf && setPlayer$$module$synpdf(media_file$$module$synpdf, media_file$$module$synpdf);
        opt$$module$synpdf.yubvid && setPlayer$$module$synpdf("", "")
    }
}

function knip$$module$synpdf(a, b, c) {
    var d = JSON.parse(JSON.stringify(b.cxs));
    b = JSON.parse(JSON.stringify(b.bxs));
    d.forEach(function (a) {
        a.cs = a.cs.map(function (a) {
            return 1 * a + c;
        });
        ['csl', 'csr'].forEach(function (key) {
            if (Array.isArray(a[key])) a[key] = a[key].map(function (y) { return y + c; });
        });
    });
    function verticalBounds(system, x) {
        var left = system.csl, right = system.csr;
        if (!Array.isArray(left) || !Array.isArray(right) || left.length < 2 || left.length !== right.length) {
            return { top: system.cs[0], bottom: system.cs[system.cs.length - 1] };
        }
        var ratio = Math.max(0, Math.min(1, (x - system.xs.x1) / (system.xs.x2 - system.xs.x1 || 1)));
        return { top: left[0] + (right[0] - left[0]) * ratio,
            bottom: left[left.length - 1] + (right[right.length - 1] - left[left.length - 1]) * ratio };
    }
    var e;
    for (e = 0; e < d.length; ++e) {
        const leftEdge = verticalBounds(d[e], d[e].xs?.x1);
        const rightEdge = verticalBounds(d[e], d[e].xs?.x2);
        const scrollY = Math.min(leftEdge.top, rightEdge.top);
        const scrollH = Math.max(leftEdge.bottom, rightEdge.bottom) - scrollY;
        var m = b[e];
        for (var f = 0; f < m.length - 1; ++f) {
            // Use absolute values for coordinates (negative = split marker)
            var n = Math.abs(m[f]);
            var l = Math.abs(m[f + 1]);
            var leftBounds = verticalBounds(d[e], n), rightBounds = verticalBounds(d[e], l);
            const g = Math.min(leftBounds.top, rightBounds.top);
            const p = Math.max(leftBounds.bottom, rightBounds.bottom);

            // If LEFT barline is negative, this is a continuation segment
            // Add it to the previous measure's linkedBoxes instead of creating new entry
            if (m[f] < 0 && deMaten$$module$synpdf.length > 0) {
                var prevMeasure = deMaten$$module$synpdf[deMaten$$module$synpdf.length - 1];
                if (!prevMeasure.linkedBoxes) {
                    prevMeasure.linkedBoxes = [];
                }
                prevMeasure.linkedBoxes.push({
                    page: Number(a.dataset?.pdfPage),
                    x: n,
                    y: g,
                    scrollY, scrollH,
                    w: l - n,
                    h: p - g
                });
                prevMeasure.split = true;
                continue;
            }

            // Normal measure - create new entry
            var isSplit = m[f + 1] < 0;
            deMaten$$module$synpdf.push({
                page: Number(a.dataset?.pdfPage),
                x: n,
                y: g,
                scrollY, scrollH,
                w: l - n,
                h: p - g,
                split: isSplit
            })
        }
    }
    for (e = deTijden$$module$synpdf.length; !opt$$module$synpdf.synbox && !deTijden$$module$synpdf.at(-1)?.end && e < deMaten$$module$synpdf.length; ++e) deTijden$$module$synpdf.push({
        t: 0 < e ? deTijden$$module$synpdf[e - 1].t +
            2 : 0,
        mix: e
    });
    return a
}

function addDummySys$$module$synpdf() {
    if (!Cs$$module$synpdf.length || !deMaten$$module$synpdf.length) {
        $("#render").toggle(!1);
        return;
    }
    var a = Cs$$module$synpdf[Cs$$module$synpdf.length - 1],
        b = a.xs.x2;
    Cs$$module$synpdf.push({
        cs: [a.cs[0], a.cs[a.cs.length - 1]],
        xs: {
            x1: b,
            x2: b - 4
        }
    });
    $("#render").toggle(!1);
    if (typeof SynpdfPartJumps !== 'undefined') {
        deMaten$$module$synpdf = SynpdfPartJumps.expandBoxes(deMetriek$$module$synpdf, deMaten$$module$synpdf);
    }
    a = deMaten$$module$synpdf[deMaten$$module$synpdf.length - 1];
    deMaten$$module$synpdf.push({
        page: a.page,
        x: a.x + a.w,
        y: a.y,
        scrollY: a.scrollY, scrollH: a.scrollH,
        w: 2,
        h: a.h
    });
    a = deTijden$$module$synpdf.length;
    !opt$$module$synpdf.synbox && !deTijden$$module$synpdf.at(-1)?.end && a < deMaten$$module$synpdf.length && deTijden$$module$synpdf.push({
        t: deTijden$$module$synpdf[a - 1].t + 2,
        mix: a
    });
    msc_wz$$module$synpdf && msc_wz$$module$synpdf.setTmargin();
    if (startSyncOnLoad$$module$synpdf && !rendering$$module$synpdf && msc_wz$$module$synpdf) {
        startSyncOnLoad$$module$synpdf = false;
        pauseer$$module$synpdf();
        msc_wz$$module$synpdf.paused = true;
        // The complete score geometry is ready, including jumps and the stop marker.
        lastSynced$$module$synpdf = -1;
        opt$$module$synpdf.synbox = 1;
        $("#synbox").prop("checked", true);
        syncChk$$module$synpdf();
        window.YubSyncGuidance?.scoreReady();
    }
}

var startSyncOnLoad$$module$synpdf = false;

function ensureNotationLoader() {
    const notation = document.getElementById('notation');
    if (!notation) return null;
    let el = document.getElementById('notation-loader');
    if (!el) {
        el = document.createElement('div');
        el.id = 'notation-loader';
        el.innerHTML = `
      <div class="nl-wrap">
        <div class="nl-line"></div>
        <div class="nl-text">Loading PDF…</div>
      </div>`;
        notation.appendChild(el);
    }
    el.style.display = 'flex';
    return el;
}
function updateNotationLoader(pct, text) {
    const el = ensureNotationLoader();
    if (!el) return;
    const line = el.querySelector('.nl-line');
    const txt = el.querySelector('.nl-text');
    if (pct != null) line.style.width = Math.max(0, Math.min(100, pct)) + '%';
    if (text) txt.textContent = text;
}
function hideNotationLoader() {
    const el = document.getElementById('notation-loader');
    if (el) el.style.display = 'none';
}

function readPdfdoc$$module$synpdf() {
    if (window.YubSyncLiveEdit?.active) return;
    opt$$module$synpdf.pagewd = opt$$module$synpdf.advncd ? opt$$module$synpdf.fixwd : deNot$$module$synpdf.clientWidth;
    schaalMetriek$$module$synpdf();
    Cs$$module$synpdf = [];
    pageStfIx$$module$synpdf = [];
    deMaten$$module$synpdf = [];
    if (!opt$$module$synpdf.synbox || startSyncOnLoad$$module$synpdf) demix$$module$synpdf = 0;
    msc_wz$$module$synpdf = null;
    skipn$$module$synpdf = parseInt(opt$$module$synpdf.skipn);
    rendering$$module$synpdf = 1;
    $("#render").html("Preparing score…").toggle(true);
    if (pdfDoc$$module$synpdf.src) {
        const image = pdfDoc$$module$synpdf;
        setTimeout(function () {
            if (image === pdfDoc$$module$synpdf) goJpeg$$module$synpdf(0);
        }, 100);
    } else {
        goPage$$module$synpdf();
    }
}

// --- load button spinner helpers -----------------
function setBtnLoading(state, ids = ['loadBtn']) {
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        if (state) {
            if (!el.dataset._label) {
                el.dataset._label = el.tagName === 'BUTTON' ? el.textContent : el.value || '';
            }
            el.classList.add('button-loading');
            el.disabled = true;
            el.setAttribute('aria-busy', 'true');
            if (el.tagName === 'BUTTON') el.textContent = 'Loading…';
        } else {
            el.classList.remove('button-loading');
            el.disabled = false;
            el.removeAttribute('aria-busy');
            const label = el.dataset._label || (el.tagName === 'BUTTON' ? 'Load' : 'Load');
            if (el.tagName === 'BUTTON') el.textContent = label;
            else el.value = label;
            delete el.dataset._label;
        }
    });
}

var pdfLoadGeneration$$module$synpdf = 0;
var pdfLoadTask$$module$synpdf = null;
var pdfView$$module$synpdf = null;

function readPdf$$module$synpdf(a, b) {
    const loadGeneration = ++pdfLoadGeneration$$module$synpdf;
    pdfView$$module$synpdf?.stop();
    pdfView$$module$synpdf = null;
    // Release the old PDF.js worker and any outstanding range requests.
    pdfLoadTask$$module$synpdf?.destroy?.()?.catch(error => console.warn('YubSync PDF cleanup failed', error));
    pdfLoadTask$$module$synpdf = null;
    initGlobals$$module$synpdf();

    // TURN SPINNER ON immediately when we start fetching
    setBtnLoading(true);  // <— add this

    var c = a, d;
    if (b === "url") d = /jpe?g$/i.test(c);
    if (b === "pdfbin") a = new Uint8Array(a);
    if (b === "jpgbin") {
        jpgData = new Uint8Array(a);
        b = "url";
        if (window.__mwYubSyncJpgObjectUrl) {
            URL.revokeObjectURL(window.__mwYubSyncJpgObjectUrl);
            window.__mwYubSyncJpgObjectUrl = null;
        }
        c = new Blob([a], { type: "image/jpeg" });
        c = URL.createObjectURL(c);
        window.__mwYubSyncJpgObjectUrl = c;
    }

    if (b === "url" && (d || /^blob:/.test(c))) {
        // JPEG path — no reliable progress, just show a generic loader
        updateNotationLoader(null, "Loading image…");
        pdfDoc$$module$synpdf = new Image();
        pdfDoc$$module$synpdf.crossOrigin = "anonymous";
        pdfDoc$$module$synpdf.src = c;
        pdfDoc$$module$synpdf.onload = function () {
            if (loadGeneration !== pdfLoadGeneration$$module$synpdf) return;
            hideNotationLoader();
            setBtnLoading(false);             // <— turn spinner OFF
            readPdfdoc$$module$synpdf();
        };
    } else {
        // PDF path (URL or binary) — use onProgress for a proper percentage
        const task = pdfjsLib.getDocument(a);
        pdfLoadTask$$module$synpdf = task;
        let downloadFinished = false;
        updateNotationLoader(0, "Starting download…");

        task.onProgress = function (p) {
            // PDF.js may report another range/stream progress event after its
            // document promise resolves. Never reopen a completed load's overlay.
            if (downloadFinished || loadGeneration !== pdfLoadGeneration$$module$synpdf) return;
            const pct = p.total ? Math.max(0, Math.min(100, Math.round(100 * p.loaded / p.total))) : null;
            const loadedMB = (p.loaded / 1048576).toFixed(1);
            const totalMB = p.total ? (p.total / 1048576).toFixed(1) : "?";
            updateNotationLoader(
                pct,
                `Downloading PDF… ${loadedMB} / ${totalMB} MB${pct != null ? ` • ${pct}%` : ""}`
            );
        };

        task.promise.then(function (doc) {
            downloadFinished = true;
            task.onProgress = null;
            if (loadGeneration !== pdfLoadGeneration$$module$synpdf) return;
            pdfDoc$$module$synpdf = doc;
            $("#pagenum").attr("max", pdfDoc$$module$synpdf.numPages);
            hideNotationLoader();
            setBtnLoading(false);             // <— turn spinner OFF
            readPdfdoc$$module$synpdf();
        }).catch(function (err) {
            downloadFinished = true;
            task.onProgress = null;
            if (loadGeneration !== pdfLoadGeneration$$module$synpdf) return;
            updateNotationLoader(null, "Failed to load PDF");
            setTimeout(function () {
                if (loadGeneration === pdfLoadGeneration$$module$synpdf) hideNotationLoader();
            }, 1200);
            setBtnLoading(false);             // <— ensure OFF on error too
            throw err;
        });
    }
}

// A database score already has the measure coordinates. Build the full timeline
// once, while keeping bitmaps only for the visible pages and their neighbors.
function goPage$$module$synpdf() {
    pdfView$$module$synpdf?.stop();
    const doc = pdfDoc$$module$synpdf;
    const width = deMetriek$$module$synpdf[0];
    const advanced = opt$$module$synpdf.advncd;
    const pages = Array.from({ length: doc.numPages }, (_, i) => i + 1);
    const saved = !advanced && pages.every(number => {
        const metrics = deMetriek$$module$synpdf[number];
        return Array.isArray(metrics?.cxs) && Array.isArray(metrics.bxs) &&
            metrics.cxs.length === metrics.bxs.length;
    });
    const canvases = new Map();
    const tasks = new Map();
    const visible = new Set();
    let wanted = new Set();
    let observer, stopped = false;
    pdfView$$module$synpdf = {
        stop() {
            stopped = true;
            observer?.disconnect();
            for (const task of tasks.values()) task?.cancel();
        }
    };

    function adjustHeight(number, canvas, height) {
        // Use the opening page's height until each page is visited. Different
        // scan sizes shift subsequent positions, never timings or measure IDs.
        const previousHeight = parseInt(canvas.style.height, 10);
        const delta = height - previousHeight;
        if (!delta) return;
        const scale = getPdfViewScale$$module$synpdf();
        const top = deNot$$module$synpdf.scrollTop;
        const above = (Number(canvas.dataset.pageOffset) + previousHeight) * scale <= top;
        canvas.style.height = height + 'px';
        for (let i = number + 1; i <= doc.numPages; ++i) {
            const data = canvases.get(i).dataset;
            data.pageOffset = Number(data.pageOffset) + delta;
        }
        for (const box of deMaten$$module$synpdf) {
            if (box.page > number) {
                box.y += delta;
                box.scrollY += delta;
            }
            for (const linked of box.linkedBoxes || []) {
                if (linked.page > number) {
                    linked.y += delta;
                    linked.scrollY += delta;
                }
            }
        }
        const current = deMaten$$module$synpdf[demix$$module$synpdf];
        if (current?.page > number) {
            msc_wz$$module$synpdf.maatloper[0].style.top = current.y + 'px';
            ycurprev$$module$synpdf = current.scrollY ?? current.y;
        }
        if (repMaten$$module$synpdf.length) msc_wz$$module$synpdf.drawRepTokens();
        if (above) deNot$$module$synpdf.scrollTop = top + delta * scale;
    }

    async function draw(number, canvas) {
        const page = await doc.getPage(number);
        if (stopped || (observer && !wanted.has(number))) return;
        const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
        if (canvas.style.height) adjustHeight(number, canvas, Math.floor(viewport.height));
        canvas.width = width;
        canvas.height = viewport.height;
        const task = page.render({ canvasContext: canvas.getContext('2d'), viewport });
        tasks.set(number, task);
        try {
            await task.promise;
            if (!stopped) canvas.dataset.pdfState = 'ready';
        } finally {
            page.cleanup?.();
        }
    }

    function release(canvas) {
        canvas.width = canvas.height = 1;
        canvas.dataset.pdfState = 'pending';
    }

    function pump() {
        if (stopped) return;
        for (const number of wanted) {
            if (tasks.size >= 2) break;
            const canvas = canvases.get(number);
            if (tasks.has(number) || canvas.dataset.pdfState !== 'pending') continue;
            tasks.set(number, null); // Reserve a slot while getPage is pending.
            draw(number, canvas).catch(error => {
                if (stopped || error.name === 'RenderingCancelledException') return;
                console.error('YubSync failed to draw page', number, error);
                canvas.dataset.pdfState = 'failed';
                canvas.width = width;
                canvas.height = parseInt(canvas.style.height, 10);
                const ctx = canvas.getContext('2d');
                ctx.font = '18px sans-serif';
                ctx.fillText('Could not load page ' + number + '. Click to retry.', 20, 40);
            }).finally(() => {
                tasks.delete(number);
                if (!wanted.has(number)) release(canvas);
                pump();
            });
        }
    }

    function schedule(entries) {
        if (stopped) return;
        for (const entry of entries) {
            const number = Number(entry.target.dataset.pdfPage);
            if (entry.isIntersecting) visible.add(number);
            else visible.delete(number);
        }
        const next = new Set(visible);
        for (const number of visible) {
            for (const neighbor of [number + 1, number - 1, number + 2]) {
                if (canvases.has(neighbor)) next.add(neighbor);
            }
        }
        for (const number of wanted) {
            if (next.has(number)) continue;
            if (tasks.has(number)) tasks.get(number)?.cancel();
            else release(canvases.get(number));
        }
        wanted = next;
        pump();
    }

    async function start() {
        // Imported scores without saved geometry need pixel detection. Advanced
        // mode also needs a real canvas for the selected page.
        if (!saved || typeof IntersectionObserver === 'undefined') {
            let offset = 0;
            for (const number of advanced ? [Number(opt$$module$synpdf.pagenum)] : pages) {
                const canvas = document.createElement('canvas');
                await draw(number, canvas);
                if (stopped) return;
                tasks.delete(number);
                offset += compPage$$module$synpdf(canvas, number, offset).height;
                if (doresize$$module$synpdf) return resizePdf$$module$synpdf();
            }
        } else {
            const first = pages.find(n => deMetriek$$module$synpdf[n].bxs.some(row => row.length > 1)) || 1;
            const opening = document.createElement('canvas');
            await draw(first, opening);
            if (stopped) return;
            tasks.delete(first);
            if (doresize$$module$synpdf) {
                doresize$$module$synpdf = 0;
                return resizePdf$$module$synpdf();
            }
            observer = new IntersectionObserver(schedule, { root: deNot$$module$synpdf });
            wanted.add(first);
            for (const number of pages) {
                const canvas = number === first ? opening : document.createElement('canvas');
                if (number !== first) release(canvas);
                canvas.style.width = width + 'px';
                canvas.style.height = opening.height + 'px';
                canvases.set(number, canvas);
                compPage$$module$synpdf(canvas, number, (number - 1) * opening.height, true);
                canvas.addEventListener('click', () => {
                    if (canvas.dataset.pdfState !== 'failed') return;
                    release(canvas);
                    pump();
                });
                observer.observe(canvas);
            }
        }
        rendering$$module$synpdf = 0;
        addDummySys$$module$synpdf();
    }

    return start().catch(error => {
        if (stopped) return;
        pdfView$$module$synpdf.stop();
        rendering$$module$synpdf = 0;
        $('#wait').hide();
        $('#render').text('Could not prepare the score. Please load it again.').show();
        console.error('YubSync failed to prepare the score', error);
    });
}
//Check for disable scrolling at end of compPage. Otherwise this messes up the doeRol scrolling line.
let disableScrollingCheck = 0;
function disableScrolling() {
    window.scrollTo(0, initialScrollTop);
}
function compPage$$module$synpdf(a, b, c, layoutOnly = false) {
    var d = deMetriek$$module$synpdf[b];
    if (!d || opt$$module$synpdf.advncd && !pageNumChanged$$module$synpdf) {
        d = countPix$$module$synpdf(a, parseInt(opt$$module$synpdf.seln));
        if (0 == d.cxs.length) return {
            height: 0
        };
        deMetriek$$module$synpdf[b] = d
    }
    pageNumChanged$$module$synpdf = 0;
    a.dataset.pdfPage = b;
    a.dataset.pageOffset = c;
    a = knip$$module$synpdf(a, d, c);
    pageStfIx$$module$synpdf.push(Cs$$module$synpdf.length);
    Cs$$module$synpdf = Cs$$module$synpdf.concat(d.cxs);
    msc_wz$$module$synpdf || startIntf$$module$synpdf(a);
    $("#notation").append(a);
    $(a).on("mousedown touchstart", kliklang$$module$synpdf);
    if (layoutOnly) return a;
    deMaten$$module$synpdf.length >= demix$$module$synpdf && msc_wz$$module$synpdf.cursorTime && msc_wz$$module$synpdf.time2x(msc_wz$$module$synpdf.cursorTime);
    maatStrepen$$module$synpdf();
    if (disableScrollingCheck === 1) disableScrolling();
    return a
}

function goJpeg$$module$synpdf(a) {   //allows loading of jpeg sheet music
    var b = document.createElement("canvas"),
        c = b.getContext("2d"),
        d = deMetriek$$module$synpdf[0] / pdfDoc$$module$synpdf.width;
    b.height = pdfDoc$$module$synpdf.height * d;
    b.width = pdfDoc$$module$synpdf.width * d;
    c.drawImage(pdfDoc$$module$synpdf, 0, 0, pdfDoc$$module$synpdf.width, pdfDoc$$module$synpdf.height, 0, 0, b.width, b.height);
    compPage$$module$synpdf(b, 1, a);
    rendering$$module$synpdf = 0;
    addDummySys$$module$synpdf()
}

function tick$$module$synpdf(a) {
    if (window.YubSyncLiveEdit?.busy) return;
    if (elmed$$module$synpdf && msc_wz$$module$synpdf && (!yubchk$$module$synpdf || elmed$$module$synpdf == ybplayer$$module$synpdf)) {
        var b = (yubchk$$module$synpdf ? (typeof getYouTubeCurrentTime$$module$synpdf === "function" ? getYouTubeCurrentTime$$module$synpdf() : elmed$$module$synpdf.getCurrentTime()) : elmed$$module$synpdf.currentTime) - offset$$module$synpdf;
        var c = b;
        opt$$module$synpdf.loop && (b > lpRec$$module$synpdf.loopEnd && (b = lpRec$$module$synpdf.loopStart), b < lpRec$$module$synpdf.loopStart && (b =
            lpRec$$module$synpdf.loopStart + TOFF$$module$synpdf), b != c && (yubchk$$module$synpdf ? elmed$$module$synpdf.seekTo(b + offset$$module$synpdf, !0) : elmed$$module$synpdf.currentTime = b + offset$$module$synpdf));
        !msc_wz$$module$synpdf || a && 0 != a % 10 || msc_wz$$module$synpdf.time2x(b)
    }
}

function getPdfViewScale$$module$synpdf() {
    return Number(window.YubSyncViewZoom?.scale) || 1;
}

// Convert mouse/touch positions to score coordinates, including zoom and scrolling.
function getNotationRelativeCoords(evt) {
    const touch = (typeof touchDev$$module$synpdf === 'undefined'
        ? (evt.type && evt.type.startsWith('touch'))
        : touchDev$$module$synpdf)
        ? (evt.originalEvent ? evt.originalEvent.changedTouches[0] : evt.changedTouches[0])
        : evt;

    // Viewport coordinates
    const clientX = touch.clientX;
    const clientY = touch.clientY;

    const notation = document.getElementById('notation');
    const rect = notation.getBoundingClientRect();
    const scale = getPdfViewScale$$module$synpdf();
    const xInNotation = (clientX - rect.left + notation.scrollLeft) / scale;
    const yInNotation = (clientY - rect.top + notation.scrollTop) / scale;

    return { xInNotation, yInNotation, clientX, clientY };
}

function kliklang$$module$synpdf(evt) {
    if (this.dataset.pdfState && this.dataset.pdfState !== 'ready') return;
    void 0 == touchDev$$module$synpdf && (touchDev$$module$synpdf = "touchstart" == evt.type);
    var $scope = touchDev$$module$synpdf ? $(this) : $("body");
    evt.stopPropagation();
    if (hideMenuHelp$$module$synpdf(0) || (touchDev$$module$synpdf && "mousedown" == evt.type)) {
        evt.preventDefault();
    } else {
        touch_moved$$module$synpdf = 0;
        var start = touchDev$$module$synpdf ? evt.originalEvent.changedTouches[0] : evt;
        var startClientY = start.clientY,
            startClientX = start.clientX;
        touch_tb$$module$synpdf = (new Date).getTime();
        var isShift = start.shiftKey;

        $scope.on(touchDev$$module$synpdf ? "touchmove" : "mousemove", function (moveEvt) {
            moveEvt.stopPropagation();
            var m = touchDev$$module$synpdf ? moveEvt.originalEvent.changedTouches[0] : moveEvt;
            touch_moved$$module$synpdf = 10 < Math.abs(m.clientY - startClientY) + Math.abs(m.clientX - startClientX);
        });

        $scope.on(touchDev$$module$synpdf ? "touchend" : "mouseup", function (endEvt) {
            endEvt.stopPropagation();
            endEvt.preventDefault();
            $scope.off("mousemove touchmove mouseup touchend");
            if (!touch_moved$$module$synpdf) {
                var endPoint = touchDev$$module$synpdf ? endEvt.originalEvent.changedTouches[0] : endEvt;
                var longOrShift = 500 < (new Date).getTime() - touch_tb$$module$synpdf || isShift;

                // *** FIXED: compute coords with window scroll + notation scroll ***
                var coords = getNotationRelativeCoords(endEvt);
                var x = coords.xInNotation;
                var y = coords.yInNotation;

                longOrShift && opt$$module$synpdf.annot ? msc_wz$$module$synpdf.annot(x, y)
                    : msc_wz$$module$synpdf.x2time(x, y, longOrShift);
            }
        });
    }
}

function annot_move$$module$synpdf(evt) {
    if (!opt$$module$synpdf.annot) return;
    var $el = $(this);
    void 0 == touchDev$$module$synpdf && (touchDev$$module$synpdf = "touchstart" == evt.type);
    var $scope = touchDev$$module$synpdf ? $el : $("body");
    var idx = parseInt($el.attr("id").replace("ant", ""), 10);
    evt.stopPropagation();
    evt.preventDefault();

    var start = touchDev$$module$synpdf ? evt.originalEvent.changedTouches[0] : evt;

    var elStart = $el.offset(); // document-based
    var scale = getPdfViewScale$$module$synpdf();
    var grabDX = (start.clientX + (window.pageXOffset || 0) - elStart.left) / scale;
    var grabDY = (start.clientY + (window.pageYOffset || 0) - elStart.top) / scale;

    var startClientY = start.clientY, startClientX = start.clientX;
    var isShift = start.shiftKey;
    touch_moved$$module$synpdf = 0;
    touch_tb$$module$synpdf = (new Date).getTime();

    $scope.on(touchDev$$module$synpdf ? "touchmove" : "mousemove", function (moveEvt) {
        moveEvt.stopPropagation();
        moveEvt.preventDefault();
        var m = touchDev$$module$synpdf ? moveEvt.originalEvent.changedTouches[0] : moveEvt;
        if (touch_moved$$module$synpdf = 10 < Math.abs(m.clientY - startClientY) + Math.abs(m.clientX - startClientX)) {
            var coords = getNotationRelativeCoords(moveEvt);
            var xInNotation = coords.xInNotation - grabDX;
            var yInNotation = coords.yInNotation - grabDY;

            // Move element visually (absolute positioned inside #notation)
            $el.css({ top: yInNotation + "px", left: xInNotation + "px" });

            // Update model
            var a = annots$$module$synpdf[idx];
            a.w = msc_wz$$module$synpdf.width;
            a.c = opt$$module$synpdf.cropx;
            a.x = Math.round(100 * xInNotation) / 100;
            a.y = Math.round(100 * yInNotation) / 100;
        }
    });

    $scope.on(touchDev$$module$synpdf ? "touchend" : "mouseup", function (upEvt) {
        upEvt.stopPropagation();
        upEvt.preventDefault();
        if (!touch_moved$$module$synpdf) {
            var dt = (new Date).getTime() - touch_tb$$module$synpdf;
            var i = parseInt($el.attr("id").replace("ant", ""), 10);
            if (dt < 500 && !isShift) {
                var val = prompt("Edit the annotation", annots$$module$synpdf[i].t);
                if (val != null) {
                    annots$$module$synpdf[i].t = val.length ? val : "right click on annotation deletes!";
                    msc_wz$$module$synpdf.draw_annots(1);
                }
            } else if (confirm("Do you really want to delete this annotation?")) {
                annots$$module$synpdf[i].d = 1;
                $el.remove();
            }
        }
        $scope.off("mousemove touchmove mouseup touchend");
    });
}

function startIntf$$module$synpdf(a) {
    elmed$$module$synpdf || (elmed$$module$synpdf = dummyPlayer$$module$synpdf);
    msc_wz$$module$synpdf = new Wijzer$$module$synpdf(times$$module$synpdf, a, msc_wz$$module$synpdf ? msc_wz$$module$synpdf.line : 0, msc_wz$$module$synpdf ? msc_wz$$module$synpdf.time_ix : 1);
    $("#wait").css("display", "none");
    $("#rollijn")
        .off("mousedown.synpdfRollijn touchstart.synpdfRollijn")
        .on("mousedown.synpdfRollijn touchstart.synpdfRollijn", lijn_shift$$module$synpdf);
    doresize$$module$synpdf = 0;
    setTimeout(setLoop$$module$synpdf,
        0)
}

function resizePdf$$module$synpdf() {
    pdfDoc$$module$synpdf && ($("#wait").text("Recomputing systems ..."), $("#wait").css({
        display: "block",
        background: "rgb(200,200,255)"
    }), readPdfdoc$$module$synpdf())
}

function resizePdfSyn$$module$synpdf() {
    rendering$$module$synpdf ? (doresize$$module$synpdf = 1, $("#wait").html("Resize waits on rendering ..."), $("#wait").css({
        display: "block",
        background: "rgb(255,200,200)"
    })) : resizePdf$$module$synpdf()
}

function drawRes$$module$synpdf(a, b, c) {
    function d(a, b) {
        for (var c, d; 5 < a.length;)
            if (c = a.length - 1, d = a[1] - a[0], c = a[c] - a[c - 1], d > b + 1 || d < b - 1) a.shift();
            else if (c > b + 1 || c < b - 1) a.pop();
            else break;
        a[a.length - 1] - a[0] < 2 * b && (a = []);
        return a
    }
    a = function (a) {
        var b, c = a[0],
            d = 0,
            e = 0,
            f = 0,
            h = 0,
            k = [];
        a.push(a[a.length - 1] - 2);
        for (b = 0; b < a.length; b++) {
            var r = a[b];
            var q = r - c;
            1 > q && -1 < q || (0 < q ? q > d && (d = q, f = b) : (0 == d && q < e && (e = q, h = b), 0 < d && (-e > d && (d = -e), k.push({
                y: f,
                t: d,
                d: f - h
            }), d = 0, e = q, f = h = b)), c = r)
        }
        return k
    }(a);
    var e = a.map(function (a) {
        return a.t
    }).sort(function (a,
        b) {
        return b - a
    }).slice(0, 10).reduce(function (a, b) {
        return a + b
    }, 0) / 10 * opt$$module$synpdf.drmpl;
    a = a.filter(function (a) {
        return a.t >= e
    });
    b = function (a, b) {
        var c = 0,
            d = {};
        for (b = 0; b < a.length; ++b) {
            var e = a[b].y;
            c = e - c;
            d[c] = (d[c] || 0) + 1;
            c = e
        }
        a = Object.keys(d).sort(function (a, b) {
            return d[b] - d[a]
        });
        return parseInt(a[0])
    }(a, b);
    annot_fontpx$$module$synpdf = 4 * b;
    spatium$$module$synpdf = b;
    b = function (a, b) {
        var c = 4,
            e, f = a[0].y,
            g = [],
            h = [f];
        for (e = 1; e < a.length; ++e) {
            var k = a[e].y;
            if (k - f <= c * b + 2) switch (h.push(k), h.length) {
                case 1:
                    break;
                case 2:
                    c = 3;
                    break;
                case 3:
                    c = 2;
                    break;
                default:
                    c = 1
            } else h = d(h, b), h.length && g.push(h), c = 3, h = [k];
            f = k
        }
        h = d(h, b);
        h.length && g.push(d(h, b));
        return g
    }(a, b);
    b.map(function (a) {
        return a.reduce(function (a, b) {
            return a + b
        }) / a.length
    });
    return b
}

function countPix$$module$synpdf(image, sliceIndex) {
    var pixelIndex, avgRowColor;  // Define the local variables
    var imageWidth = image.width;  // Get the width of the image
    var g = 4 * imageWidth;  // Multiply width by 4 for later calculations
    var imageHeight = image.height;  // Get the height of the image
    var imagePixelData = image.getContext("2d").getImageData(0, 0, imageWidth, imageHeight).data;  // Extract the image data (RGBA values for each pixel)
    var currentPixelOffset = 0;  // Initialize variables for the upcoming loop
    var colorIntensityArray = [];
    var loopStartOffset = 3 * g / 4, loopEndOffset = g;  // Some calculations for the loop parameters
    opt$$module$synpdf.eerst && (loopStartOffset = 0, loopEndOffset = g / 4);  // Change loop offsets based on opt$$module$synpdf.eerst
    for (currentRow = 0; currentRow < imageHeight; currentRow++) {  // Go through each row in the image
        var colorSum = 0;  // Initialize colorSum, which will contain sum of pixels' color
        for (pixelIndex = currentPixelOffset + loopStartOffset; pixelIndex < currentPixelOffset + loopEndOffset; pixelIndex += 4)
            colorSum += imagePixelData[pixelIndex], colorSum += imagePixelData[pixelIndex + 1], colorSum += imagePixelData[pixelIndex + 2];  // Calculate the average color value in each row
        avgRowColor = colorSum / (3 * (loopEndOffset - loopStartOffset));  // Get an average color value
        colorIntensityArray.push(avgRowColor);  // Add this value into colorIntensityArray
        currentPixelOffset += g  // Increase currentPixelOffset for the next iteration
    }
    let drawResResult = drawRes$$module$synpdf(colorIntensityArray, imageWidth, imageHeight);  // Draw the results of the pixel analysis
    for (drawResResult = countVsys$$module$synpdf(drawResResult, g, imagePixelData); drawResResult.length && skipn$$module$synpdf;) drawResResult.shift(), --skipn$$module$synpdf;  // Further process the image data
    sliceIndex && (drawResResult = drawResResult.slice(sliceIndex - 1, sliceIndex));  // Slice the results based on parameter 'b'
    sliceIndex = findBarLines$$module$synpdf(drawResResult, g, imagePixelData);  // Find bar lines
    return {
        cxs: drawResResult,  // Return the results
        bxs: sliceIndex
    }
}

function countVsys$$module$synpdf(a, b, c) {
    var d, e, f, g = [],
        p = [],
        m = [];
    for (f = 0; f < a.length; ++f) {
        var n = a[f][0];
        var l = a[f][a[f].length - 1];
        var h = [];
        for (d = 0; d < b; d += 4) {
            var k = 0;
            for (e = n * b + d; e < l * b + d; e += b) k += c[e], k += c[e + 1], k += c[e + 2];
            h.push(k / (3 * (l - n)))
        }
        for (d = k = 0; d < h.length; ++d) h[d] > k && (k = h[d]);
        witArr$$module$synpdf[f] = k * opt$$module$synpdf.zwgrens;
        d = Math.floor(h.length / 2);
        e = d + d / 2;
        for (n = 0; d < e; d++) l = h[d], l > k - 10 && (n += 1);
        if (!(5 < n) || opt$$module$synpdf.eerst) {
            g.push(a[f]);
            l = [];
            for (d = 0; d < h.length;)
                if (h[d] > k - 15) d += 1;
                else {
                    for (e =
                        d; d < h.length && h[d] <= k - 5;) d += 1;
                    l.push([e, d - 1])
                } l.sort(function (a, b) {
                    return b[1] - b[0] - (a[1] - a[0])
                });
            h = l[0][0];
            d = l[0][1];
            m.push({
                x1: h,
                x2: d
            })
        }
    }
    a = g;
    g = [];
    if (0 == a.length) return a;
    for (f = 0; f < a.length - 1; ++f) {
        l = a[f][a[f].length - 1];
        n = a[f + 1][0];
        h = [];
        for (d = 0; d < b; d += 4) {
            k = 0;
            for (e = l * b + d; e < n * b + d; e += b) k += c[e], k += c[e + 1], k += c[e + 2];
            h.push(k / (3 * (n - l)))
        }
        e = h[0];
        for (d = k = 0; d < h.length; d++) l = h[d], e = Math.abs(l - e), 10 < e && e > k && (k = e), e = l;
        0 < k && p.push(k)
    }
    f = p.slice();
    f.sort(function (a, b) {
        return a - b
    });
    d = f[0];
    h = f[f.length - 1];
    b = d;
    c = h;
    d = [d];
    l = [h];
    $("#sysprf").prop("checked") && f.reverse();
    for (k = 1; k < f.length - 1; ++k) h = f[k], h - b > c - h ? l.push(h) : d.push(h), b = d.reduce(function (a, b) {
        return a + b
    }, 0) / d.length, c = l.reduce(function (a, b) {
        return a + b
    }, 0) / l.length;
    d = c > opt$$module$synpdf.drmpl2 * b && 5 * l.length > d.length && !opt$$module$synpdf.onestf;
    for (f = 0; f < a.length - 1; ++f) h = p[f], d & h - b > c - h || 0 == opt$$module$synpdf.drmpl2 ? a[f + 1] = a[f].concat(a[f + 1]) : g.push({
        cs: a[f],
        xs: m[f]
    });
    g.push({
        cs: a[f],
        xs: m[f]
    });
    return g
}

function findBarLines$$module$synpdf(a, b, c) {
    var d, e, f, g, p = opt$$module$synpdf.mtdrmpl,
        m = opt$$module$synpdf.voorna,
        n = 1 * opt$$module$synpdf.dx,
        l = 2 * spatium$$module$synpdf,
        h = [];
    for (d = 0; d < a.length; ++d) {
        var k = 3 * witArr$$module$synpdf[d];
        var r = a[d].xs;
        var q = r.x1 + 50;
        var u = r.x2 - 20;
        q >= u && (q = r.x1, u = r.x2);
        var t = a[d].cs;
        var v = t[0];
        var w = t[t.length - 1];
        var C = (v - l) * b;
        var z = v * b;
        var A = w * b;
        var D = (w + l) * b;
        t = [];
        var y = [];
        for (f = 0; f < b; f += 4) {
            var B = e = 0;
            for (g = C + f; g < z + f; g += b) {
                var x = c[g] + c[g + 1] + c[g + 2];
                e += x
            }
            for (g = z + f; g < A + f; g += b) {
                x =
                    c[g] + c[g + 1] + c[g + 2];
                var E = c[g + 4] + c[g + 5] + c[g + 6];
                B += Math.min(x, E) < k ? 1 : 0;
                e += x
            }
            for (g = A + f; g < D + f; g += b) x = c[g] + c[g + 1] + c[g + 2], e += x;
            t.push(e / (3 * (w - v + 2 * l)));
            y.push(B)
        }
        f = y.slice(q, u);
        f.sort(function (a, b) {
            return b - a
        });
        k = f[0];
        w = v = 0;
        for (f = q; f < u; f++) q = y[f], q > k * p && (t[f - n] > v && (v = t[f - n]), t[f + n] > w && (w = t[f + n]));
        e = [r.x1];
        u = e[0];
        for (f = 5; f < t.length - 5; f++) q = y[f], q > k * p && t[f - n] > v * m && t[f + n] > w * m && f - u > 3 * spatium$$module$synpdf && (e.push(f), u = f);
        r.x2 - u > 3 * spatium$$module$synpdf && e.push(r.x2);
        h.push(e)
    }
    return h
}

function maatStrepen$$module$synpdf() {
    $(".maten").remove();
    if (opt$$module$synpdf.advncd)
        for (var a = 0; a < deMaten$$module$synpdf.length; ++a) {
            var b = deMaten$$module$synpdf[a];
            // Use purple for split measures, otherwise alternating green/blue
            var bgColor = b.split
                ? "rgba(180, 100, 255, 0.35)"  // Light purple for split measures
                : (a & 1 ? "rgba(0,255,0,0.2)" : "rgba(0,0,255,0.2)");
            var box = $('<div class="maten"/>').css({
                background: bgColor,
                left: b.x,
                top: b.y,
                width: b.w,
                height: b.h
            });
            $("#notation").append(box);

            // Also draw linkedBoxes for split measures (second half)
            if (b.linkedBoxes) {
                for (var i = 0; i < b.linkedBoxes.length; i++) {
                    var lbox = b.linkedBoxes[i];
                    var linkedEl = $('<div class="maten"/>').css({
                        background: "rgba(180, 100, 255, 0.35)",  // Purple for linked boxes
                        left: lbox.x,
                        top: lbox.y,
                        width: lbox.w,
                        height: lbox.h
                    });
                    $("#notation").append(linkedEl);
                }
            }
        }
}

function readDbxFile$$module$synpdf(a) {
    $("#err").text("");
    metric_arr$$module$synpdf = tix_lb$$module$synpdf = offset_js$$module$synpdf = times_arr$$module$synpdf = void 0;
    deMetriek$$module$synpdf = [opt$$module$synpdf.pagewd];
    adv_settings$$module$synpdf = void 0;
    annots$$module$synpdf = [];
    initLoopRec$$module$synpdf();
    var b = a[0].link;
    b = b.replace("www.dropbox", "dl.dropboxusercontent").split("?")[0];
    a = a[0].name.split(".");
    scoreFnm$$module$synpdf = a[0];
    $("#wait").html("Loading ...");
    $("#wait").toggle(!0);
    $("#err").text("link: " +
        b + "\n");
    /(pdf$)|(jpe?g$)/i.test(a[1]) ? (pdfFnm$$module$synpdf = b, readPdf$$module$synpdf(b, "url")) : get_file$$module$synpdf(b, function (a) {
        0 <= a.indexOf("//# This page") || 0 <= xs.indexOf("play_list") ? (initPreload$$module$synpdf(), evalPreload$$module$synpdf(a), msc_check_preload$$module$synpdf()) : $("#wait").append("<br>not a preload file")
    })
}

function readPdfOrJs$$module$synpdf(a) {
    // Convert the first 4000 bytes of the array buffer to a string
    const initialContent = arrbuf2str$$module$synpdf(a.slice(0, 4000));

    // Check if the "impbox" checkbox is checked
    if ($("#impbox").prop("checked")) {
        // Copy timing data if the checkbox is checked
        copyTiming$$module$synpdf(initialContent, a);
    } else {
        // Reset some state variables
        msc_wz$$module$synpdf = null;

        // Check if the content indicates a preloadable JS file
        if (
            initialContent.includes("//# This page") ||
            initialContent.includes("play_list")
        ) {
            initPreload$$module$synpdf(); // Initialize preload
            const fullContent = arrbuf2str$$module$synpdf(a); // Convert entire buffer to string
            evalPreload$$module$synpdf(fullContent); // Evaluate the preloaded JS
            msc_check_preload$$module$synpdf(); // Check preload state
        } else if (/jpe?g$/i.test(pdfFnm$$module$synpdf)) {
            // If the file name ends in .jpg or .jpeg, treat it as image binary
            readPdf$$module$synpdf(a, "jpgbin");
        } else {
            // Otherwise, treat it as a regular PDF
            readPdf$$module$synpdf(a, "pdfbin");
        }
    }
}

function readLocalFile$$module$synpdf(file = null) {
    metric_arr$$module$synpdf = tix_lb$$module$synpdf = offset_js$$module$synpdf = times_arr$$module$synpdf = void 0;
    deMetriek$$module$synpdf = [opt$$module$synpdf.pagewd];
    adv_settings$$module$synpdf = void 0;
    annots$$module$synpdf = [];
    initLoopRec$$module$synpdf();

    var reader = new FileReader();
    reader.onload = function () {
        readPdfOrJs$$module$synpdf(reader.result);
    };

    var selectedFile = file || $("#fknp").prop("files")[0];
    if (!selectedFile) {
        $("#err").text("No file selected.");
        return;
    }

    // Ensure selectedFile has a name property
    if (typeof selectedFile.name !== 'string') {
        console.error("Selected file does not have a valid 'name' property.");
        $("#err").text("Selected file is invalid.");
        return;
    }

    pdfFnm$$module$synpdf = selectedFile.name;
    scoreFnm$$module$synpdf = selectedFile.name.split(".")[0];

    reader.readAsArrayBuffer(selectedFile);
}

function readMedia$$module$synpdf(a, b) {
    if ("dbx" == a) {
        a = b[0];
        b = a.link;
    } else {
        a = "dd" == a ? b[0] : $("#mknp").prop("files")[0];
        if (window.__mwYubSyncMediaObjectUrl) {
            window.URL.revokeObjectURL(window.__mwYubSyncMediaObjectUrl);
            window.__mwYubSyncMediaObjectUrl = null;
        }
        b = window.URL.createObjectURL(a);
        window.__mwYubSyncMediaObjectUrl = b;
    }
    setPlayer$$module$synpdf(a.name, b)
}

function readMediaYub$$module$synpdf() {
    const yubidField = document.getElementById('yubid');
    const enteredId = yubidField.value.trim();

    // Check if the entered ID exists in global Set
    if (youtubeIds.has(enteredId)) {
        alert('YouTube video is already synced and in the database. Please find a different video to sync.');
        return

    } else {
        //No database menus here
        //$('#database-menus').hide();
        if ($("#yubid")[0].checkValidity()) {
            window.dispatchEvent(new CustomEvent('yubsync:before-video-load'));
            opt$$module$synpdf.yubvid = $("#yubid").val();
            setPlayer$$module$synpdf("", "");
        } else alert("The youtube video id should be 11 characters long,\neach from 'A' to 'Z', 'a' to 'z', '0' to '9', '-' or '_'");
    }
}

function initPbRates$$module$synpdf(a, b, c) {
    var baseMax = Math.min(b, 2);
    for (pbrates$$module$synpdf = []; a <= baseMax + .001; a += c) {
        a = Math.round(100 * a) / 100;
        pbrates$$module$synpdf.push(a);
    }
    if (b > 2) {
        for (var fast = 2.25; fast <= b + .001; fast += .25) {
            fast = Math.round(100 * fast) / 100;
            pbrates$$module$synpdf.push(fast);
        }
    }
}

function getYouTubeIframe$$module$synpdf() {
    if (elmed$$module$synpdf && typeof elmed$$module$synpdf.getIframe === "function") {
        return elmed$$module$synpdf.getIframe();
    }
    if (ybplayer$$module$synpdf && typeof ybplayer$$module$synpdf.getIframe === "function") {
        return ybplayer$$module$synpdf.getIframe();
    }
    if (typeof document !== "undefined") {
        var el = document.getElementById("vidyub");
        if (el && el.tagName === "IFRAME") return el;
    }
    return null;
}

function getYouTubeIframeOrigin$$module$synpdf(iframe) {
    try {
        var src = iframe && iframe.src ? iframe.src : "";
        if (!src) return "";
        var origin = new URL(src, typeof location !== "undefined" ? location.href : "https://monkeywrenchdb.org").origin;
        return (origin === "https://www.youtube.com" || origin === "https://www.youtube-nocookie.com") ? origin : "";
    } catch (_e) {
        return "";
    }
}

function pingYouTubeSpeedBridge$$module$synpdf() {
    var iframe = getYouTubeIframe$$module$synpdf();
    var origin = getYouTubeIframeOrigin$$module$synpdf(iframe);
    if (!iframe || !iframe.contentWindow || !origin) return;
    try {
        iframe.contentWindow.postMessage({ type: "mw-yubsync-speed-ping" }, origin);
    } catch (_e) {}
}

function postYouTubeSpeed$$module$synpdf(rate) {
    var iframe = getYouTubeIframe$$module$synpdf();
    var origin = yubsyncSpeedBridgeOrigin$$module$synpdf || getYouTubeIframeOrigin$$module$synpdf(iframe);
    if (!iframe || !iframe.contentWindow || !origin) return false;
    try {
        iframe.contentWindow.postMessage({ type: "mw-yubsync-set-rate", rate: rate }, origin);
        return true;
    } catch (_e) {
        return false;
    }
}

function getYouTubeClockNow$$module$synpdf() {
    return typeof performance !== "undefined" && typeof performance.now === "function"
        ? performance.now()
        : Date.now();
}

function getYouTubeCurrentTime$$module$synpdf() {
    var clock = yubsyncBridgeClock$$module$synpdf;
    if (clock && yubsyncSpeedBridgeOrigin$$module$synpdf && opt$$module$synpdf && opt$$module$synpdf.speed > 2) {
        var ageMs = getYouTubeClockNow$$module$synpdf() - clock.receivedAt;
        if (ageMs >= 0 && ageMs < 1000) {
            return clock.currentTime + (clock.playing ? (ageMs / 1000) * clock.playbackRate : 0);
        }
    }
    return elmed$$module$synpdf.getCurrentTime();
}

function handleYouTubeSpeedBridgeMessage$$module$synpdf(event) {
    var data = event && event.data;
    if (!data || typeof data !== "object") return false;
    if (data.type !== "mw-yubsync-speed-ready" && data.type !== "mw-yubsync-clock") return false;
    if (event.origin !== "https://www.youtube.com" && event.origin !== "https://www.youtube-nocookie.com") return false;
    var iframe = getYouTubeIframe$$module$synpdf();
    if (!iframe || !iframe.contentWindow || event.source !== iframe.contentWindow) return false;
    if (data.type === "mw-yubsync-clock") {
        var ct = Number(data.currentTime);
        var pr = Number(data.playbackRate);
        if (Number.isFinite(ct) && ct >= 0 && Number.isFinite(pr) && pr > 0) {
            yubsyncBridgeClock$$module$synpdf = {
                currentTime: ct,
                playbackRate: pr,
                playing: !!data.playing,
                receivedAt: getYouTubeClockNow$$module$synpdf()
            };
        }
        return true;
    }
    var parsedMax = Number(data.maxRate);
    var maxRate = Number.isFinite(parsedMax) ? Math.max(2, Math.min(4, parsedMax)) : 2;
    yubsyncSpeedBridgeOrigin$$module$synpdf = event.origin;
    yubsyncMaxSpeed$$module$synpdf = maxRate;
    initPbRates$$module$synpdf(.1, maxRate, .05);
    if (typeof $ === "function") {
        $("#speed").attr({
            max: maxRate.toFixed(1),
            title: "0.1 <= float <= " + maxRate.toFixed(1)
        });
    }
    if (opt$$module$synpdf && yubchk$$module$synpdf && elmed$$module$synpdf && opt$$module$synpdf.speed > 2) {
        postYouTubeSpeed$$module$synpdf(opt$$module$synpdf.speed);
    }
    return true;
}

if (typeof window !== "undefined") {
    window.__mwYubSyncNativeSpeedBridge = true;
}

// We don't need this anymore
// function medbtnSwitch$$module$synpdf() {
//     var a = $("#yubuse").prop("checked");
//     $("#medlbl").css("display", a ? "none" : "block");
//     $("#yvdlbl").css("display", a ? "block" : "none")
// }

function yubApiReady$$module$synpdf() {
    ybplayer$$module$synpdf = new YT.Player("vidyub", {
        playerVars: {
            disablekb: 1 // keyboard controls mess up measure nav
        },
        events: {
            onReady: function () {
                $("#yubuse").prop("checked", !0);
                // Not needed
                //medbtnSwitch$$module$synpdf();
                if (typeof pingYouTubeSpeedBridge$$module$synpdf === "function") pingYouTubeSpeedBridge$$module$synpdf();
                yubload$$module$synpdf()
            },
            onStateChange: function (a) {
                if (!yubchk$$module$synpdf || !opt$$module$synpdf.yubvid) return;
                a.data == YT.PlayerState.PLAYING ? (dummyPlayer$$module$synpdf.setKlok(tick$$module$synpdf, 100), setSpeed$$module$synpdf(0), setPauseState$$module$synpdf(!1)) : (dummyPlayer$$module$synpdf.clearKlok(), setPauseState$$module$synpdf(!0));
                a.data == YT.PlayerState.CUED && setNotationHeight$$module$synpdf();
                window.YubSyncTutorial?.playbackChanged();
            }
        }
    })
}

function yubload$$module$synpdf(a) {
    function b(a) {
        // Always enabled so don't need this
        // $("#yubuse").attr("disabled", a);
        // $("#yublbl").css("color", a ? "#aaa" : "#000");
        $("#yubload").toggle(a)
    }
    a && (onYouTubeAPIContinue$$module$synpdf = a);
    "undefined" == typeof YT ? (b(!0), $("#yubuse").prop("checked", !1), $.getScript("https://www.youtube.com/iframe_api")) : (b(!1), onYouTubeAPIContinue$$module$synpdf())
}

function resetSyncVideo$$module$synpdf() {
    opt$$module$synpdf.yubvid = '';
    delete opt_url$$module$synpdf.yubvid;
    window.yubsyncLoadedVideoId = null;
    if (typeof yubsyncBridgeClock$$module$synpdf !== "undefined") yubsyncBridgeClock$$module$synpdf = null;
    // An iframe API request from the previous recording may still be pending.
    onYouTubeAPIContinue$$module$synpdf = function () {};
    yubchk$$module$synpdf = 0;
    elmed$$module$synpdf = null;
    dummyPlayer$$module$synpdf.pause();
    dummyPlayer$$module$synpdf.currentTime = 0;
    elmed$$module$synpdf = dummyPlayer$$module$synpdf;
    media_file$$module$synpdf = mediaFnm$$module$synpdf = '';
    ybplayer$$module$synpdf?.stopVideo?.();
    ybplayer$$module$synpdf?.clearVideo?.();
    $("#vidyub, #yubload").hide();
    $("#yubid, #youtube_id, #recordingsAlready").val('');
    $("#yubuse").prop("checked", false);
    if (msc_wz$$module$synpdf) msc_wz$$module$synpdf.paused = true;
}

function setPlayer$$module$synpdf(a, b) {
    b = b.replace("www.dropbox", "dl.dropboxusercontent").split("?")[0];
    mediaFnm$$module$synpdf = 0 == b.indexOf("http") ? b : a;
    a = a.split("?")[0];
    $("#vid, #aud").attr("src", "");
    ybplayer$$module$synpdf && ybplayer$$module$synpdf.stopVideo();
    dummyPlayer$$module$synpdf.pause();
    var c = 0 <= opt$$module$synpdf.btime ? opt$$module$synpdf.btime : offset$$module$synpdf;
    if (a) {
        yubchk$$module$synpdf = 0;
        if (/\.webm$|\.mp4$/i.test(a)) {
            a = $("#vid");
            if (0 == a.length) return;
            $("#vidyub, #aud").css("display",
                "none")
        } else {
            a = $("#aud");
            if (0 == a.length) return;
            $("#vidyub, #vid").css("display", "none")
        }
        a.css("display", "inline-block");
        elmed$$module$synpdf = a.get(0);
        /\.ogg$/i.test(b) && (elmed$$module$synpdf.canPlayType("audio/ogg") || (b = b.replace(/\.ogg$/i, ".mp3")));
        /\.webm$/i.test(b) && (elmed$$module$synpdf.canPlayType("video/webm") || (b = b.replace(/\.webm$/i, ".mp4")));
        a.attr("src", b);
        a.on("timeupdate", function () {
            hasMixer$$module$synpdf ? .5 < Math.abs(mixplayer$$module$mixer.currentTime - elmed$$module$synpdf.currentTime) &&
                (mixplayer$$module$mixer.currentTime = elmed$$module$synpdf.currentTime, tick$$module$synpdf()) : tick$$module$synpdf()
        });
        a.on("playing", function () {
            dummyPlayer$$module$synpdf.setKlok(null, 0);
            elmed$$module$synpdf.playbackRate = opt$$module$synpdf.speed;
            setPauseState$$module$synpdf(!1)
        });
        a.on("pause", function () {
            dummyPlayer$$module$synpdf.clearKlok();
            setPauseState$$module$synpdf(!0)
        });
        a.on("loadedmetadata", function () {
            setNotationHeight$$module$synpdf();
            elmed$$module$synpdf.currentTime = c
        });
        initPbRates$$module$synpdf(.5,
            2, .05);
        setSpeed$$module$synpdf(0);
        setNotationHeight$$module$synpdf() // below media_height is changed from 30% to 200px
    } else yubchk$$module$synpdf = 1, opt$$module$synpdf.media_height || (opt$$module$synpdf.media_height = "200px"), $("#vid, #aud").css("display", "none"), $("#vidyub").css("display", "inline-block"), yubload$$module$synpdf(function () {
        if (!yubchk$$module$synpdf || !opt$$module$synpdf.yubvid) return;
        elmed$$module$synpdf = ybplayer$$module$synpdf;
        /// pbrates$$module$synpdf = elmed$$module$synpdf.getAvailablePlaybackRates();     ///COMMENTING OUT ALLOWS YOUTUBE RATES AT 0.05 SPEED INCREMENT
        setSpeed$$module$synpdf(0);
        setNotationHeight$$module$synpdf();
        if (typeof yubsyncBridgeClock$$module$synpdf !== "undefined") yubsyncBridgeClock$$module$synpdf = null;
        elmed$$module$synpdf.cueVideoById({
            videoId: opt$$module$synpdf.yubvid,
            startSeconds: c
        });
        if (typeof pingYouTubeSpeedBridge$$module$synpdf === "function") pingYouTubeSpeedBridge$$module$synpdf();
        window.yubsyncLoadedVideoId = opt$$module$synpdf.yubvid;
        window.dispatchEvent(new CustomEvent('yubsync:video-ready'));
    })
}

function setNotationHeight$$module$synpdf() {
    $("#buttons").toggleClass("noheight", !!opt$$module$synpdf.noplyr);
    $("#knop").toggle(!!opt$$module$synpdf.playbtn);
    var a = parseFloat($("#buttons").css("height"));
    $("#vidyub").css("width", (1.52 * a).toFixed());
    msc_wz$$module$synpdf && msc_wz$$module$synpdf.setTmargin()
}

function msc_shift$$module$synpdf(a) {
    if (!hideMenuHelp$$module$synpdf(0) && "buttons" == a.target.id) {
        a.preventDefault();
        a.stopPropagation();
        $("#buttons").toggleClass("rolgroen", !0);
        var b = "touchstart" == a.type,
            c = $("#buttons"),
            d = b ? a.originalEvent.touches[0].clientY : a.pageY,
            e = $("#buttons").height();
        c.css("cursor", "row-resize");
        c.on(b ? "touchmove" : "mousemove", function (a) {
            var c = $("body").height();
            opt$$module$synpdf.media_height = (100 * (e + (b ? a.originalEvent.touches[0].clientY : a.clientY) - d) / c).toFixed() + "%";
            $("#buttons").css("height",
                opt$$module$synpdf.media_height)
        });
        c.on(b ? "touchend" : "mouseup", function (a) {
            c.css("cursor", "initial");
            $("#buttons").toggleClass("rolgroen", !1);
            c.off("mousemove touchmove mouseup touchend");
            setNotationHeight$$module$synpdf()
        })
    }
}

function lijn_shift$$module$synpdf(a) {
    a.preventDefault();
    a.stopPropagation();
    var b = "touchstart" == a.type;
    $("#rollijn").toggleClass("rolgroen");
    var c = b ? $("#rollijn") : $("body");
    c.on(b ? "touchmove" : "mousemove", function (a) {
        msc_wz$$module$synpdf?.setTmargin(b ? a.originalEvent.touches[0].clientY : a.clientY);
    });
    c.on(b ? "touchend" : "mouseup", function (a) {
        c.off("mousemove touchmove mouseup touchend");
        $("#rollijn").toggleClass("rolgroen")
    })
}

function setSpeed$$module$synpdf(a) {
    if (2 == a) {
        var parsed = parseFloat($("#speed").val());
        if (!Number.isFinite(parsed)) {
            a = 0;
        } else {
            var b = parsed - opt$$module$synpdf.speed;
            0 === b ? a = 0 : .06 >= Math.abs(b) ? a = 0 < b ? 1 : -1 : (opt$$module$synpdf.speed = parsed, a = 0)
        }
    }
    b = pbrates$$module$synpdf.map(function (a, b) {
        return {
            x: Math.abs(a - opt$$module$synpdf.speed),
            i: b
        }
    }).sort(function (a, b) {
        return a.x - b.x
    })[0].i; - 1 == a && 0 < b && (opt$$module$synpdf.speed = pbrates$$module$synpdf[b + a]);
    1 == a && b < pbrates$$module$synpdf.length - 1 && (opt$$module$synpdf.speed = pbrates$$module$synpdf[b + a]);
    0 == a && (opt$$module$synpdf.speed = pbrates$$module$synpdf[b]);
    $("#speed").val(opt$$module$synpdf.speed.toFixed(2));
    elmed$$module$synpdf && !yubchk$$module$synpdf && (elmed$$module$synpdf.playbackRate = opt$$module$synpdf.speed);
    if (elmed$$module$synpdf && yubchk$$module$synpdf) {
        if (opt$$module$synpdf.speed > 2 && yubsyncSpeedBridgeOrigin$$module$synpdf) {
            postYouTubeSpeed$$module$synpdf(opt$$module$synpdf.speed);
        } else {
            if (yubsyncSpeedBridgeOrigin$$module$synpdf) {
                postYouTubeSpeed$$module$synpdf(opt$$module$synpdf.speed);
            }
            elmed$$module$synpdf.setPlaybackRate(opt$$module$synpdf.speed);
        }
    }
}

function setLoop$$module$synpdf() {
    msc_wz$$module$synpdf && msc_wz$$module$synpdf.drawTags();
    0 < detix$$module$synpdf && 0 == deTijden$$module$synpdf[detix$$module$synpdf].t && msc_wz$$module$synpdf.goMsre(1, {});
    opt$$module$synpdf.loop = $("#loop").prop("checked");
    $("#atag").css("display", opt$$module$synpdf.loop ? "block" : "none");
    $("#btag").css("display", opt$$module$synpdf.loop ? "block" : "none");
    tick$$module$synpdf()
}
var in_count_in$$module$synpdf = 0;

function do_count_in$$module$synpdf(a, b) {
    function c() {
        $("#countin").toggle(!1);
        clearInterval(in_count_in$$module$synpdf);
        in_count_in$$module$synpdf = 0
    }

    function d() {
        $("#countin").html("<b>" + e.num + "</b>").toggle(!0);
        0 == e.num-- && (c(), playPause$$module$synpdf(a, b))
    }
    if (in_count_in$$module$synpdf) c();
    else {
        a = a.replace(":true", ":false");
        var e = msc_wz$$module$synpdf.compCountIn();
        d();
        in_count_in$$module$synpdf = setInterval(d, 1E3 * e.time)
    }
}

function playPause$$module$synpdf(a, b) {
    if (window.YubSyncLiveEdit?.busy) return;
    if (elmed$$module$synpdf) {
        var c = a.split(":"),
            d = "true" == c[0],
            e = parseFloat(c[1]);
        c = "true" == c[2];
        var f = yubchk$$module$synpdf ? elmed$$module$synpdf.getPlayerState() : 0,
            g = yubchk$$module$synpdf ? 1 != f : elmed$$module$synpdf.paused;
        if (yubchk$$module$synpdf) {
            if (typeof yubsyncBridgeClock$$module$synpdf !== "undefined") yubsyncBridgeClock$$module$synpdf = null;
            5 != f && elmed$$module$synpdf.seekTo(e, !0);
        } else elmed$$module$synpdf.currentTime = e;
        msc_wz$$module$synpdf && msc_wz$$module$synpdf.time2x(e - offset$$module$synpdf);
        if (d) {
            if (g) {
                if (c) {
                    do_count_in$$module$synpdf(a,
                        b);
                    return
                }
                if (b) {
                    setTimeout(function () {
                        playPause$$module$synpdf(a, 0)
                    }, b);
                    return
                }
                yubchk$$module$synpdf ? elmed$$module$synpdf.playVideo() : elmed$$module$synpdf.play()
            } else yubchk$$module$synpdf ? 5 != f && elmed$$module$synpdf.pauseVideo() : elmed$$module$synpdf.pause();
            msc_wz$$module$synpdf && (msc_wz$$module$synpdf.paused = !g)
        }
    }
}

function playPause2$$module$synpdf(a, b) {
    a = a + ":" + b.toFixed(2) + ":" + (a && $("#cntin").prop("checked"));
    sok$$module$synpdf ? sok$$module$synpdf.send(a) : playPause$$module$synpdf(a, 0)
}

function sendMsg$$module$synpdf(a) {
    window.parent.postMessage(a);
    window.postMessage(a)
}

function setPauseState$$module$synpdf(a) {
    msc_wz$$module$synpdf && (msc_wz$$module$synpdf.paused = a, $("#knop").val(a ? "Play" : "Pause"), $("#yubsync-timing-strip").toggleClass("is-playing", !a), $("#vidyub, #vid").blur(), sendMsg$$module$synpdf(a ? "paused" : "playing"))
}

function pauseer$$module$synpdf() {
    yubchk$$module$synpdf ? 1 == elmed$$module$synpdf.getPlayerState() && elmed$$module$synpdf.pauseVideo() : elmed$$module$synpdf.paused || elmed$$module$synpdf.pause()
}

//Global scroll position variable
let initialScrollTop = window.scrollY; // Store the initial scroll position

function keyDown$$module$synpdf(a) {
    if (window.YubSyncLiveEdit?.busy) return;
    if (a.target?.closest?.('input:not([type="button"]):not([type="submit"]):not([type="checkbox"]), textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    var b = a.key,
        c = 1;
    if (b === 't' || b === 'T') {
        if (a.ctrlKey || a.altKey || a.metaKey || a.shiftKey || a.repeat || a.originalEvent?.repeat ||
            a.isComposing || a.originalEvent?.isComposing) return;
        toggleSystemAlignment$$module$synpdf();
        return;
    }
    if (b === "Delete" && !a.altKey && !a.ctrlKey && !a.shiftKey && !a.metaKey &&
        opt$$module$synpdf.synbox && msc_wz$$module$synpdf?.selectedRepeat) {
        a.preventDefault && a.preventDefault();
        msc_wz$$module$synpdf.removeRepeat(msc_wz$$module$synpdf.selectedRepeat.index);
        return;
    }
    // Modified Left and Right adjust timing. Unmodified arrows handle navigation.
    const direction = ['ArrowRight', 'Right'].includes(b) ? 1 :
        ['ArrowLeft', 'Left'].includes(b) ? -1 : 0;
    if (direction && (a.ctrlKey || a.shiftKey) && !a.altKey && !a.metaKey) {
        a.preventDefault && a.preventDefault();
        if (!msc_wz$$module$synpdf) return;
        // Offset adjustments remain available after syncing is complete.
        if (a.ctrlKey) msc_wz$$module$synpdf.changeOffset(direction * gFac$$module$synpdf);
        else msc_wz$$module$synpdf.changeTimesKeyb(direction * gFac$$module$synpdf);
        msc_wz$$module$synpdf.showSyncInfo();
        return;
    }
    switch (b) {
        case "ArrowLeft":
        case "Left":
            msc_wz$$module$synpdf.goMsre(0, a);
            break;
        case "ArrowRight":
        case "Right":
            msc_wz$$module$synpdf.goMsre(1, a);
            break;
        case "ArrowUp":
        case "Up":
            msc_wz$$module$synpdf.goUpDown(0, 0, a);
            break;
        case "ArrowDown":
        case "Down":
            if (opt$$module$synpdf.synbox && window.yubsyncCanStampWithDownArrow === true &&
                !a.altKey && !a.ctrlKey && !a.shiftKey && !a.metaKey) {
                a.preventDefault && a.preventDefault();
                msc_wz$$module$synpdf.keySync('b');
            } else {
                msc_wz$$module$synpdf.goUpDown(1, 0, a);
            }
            break;
        case "PageUp":
            msc_wz$$module$synpdf.goUpDown(0, 1, a);
            break;
        case "PageDown":
            msc_wz$$module$synpdf.goUpDown(1, 1, a);
            break;
        case "Spacebar":
        case " ":
            a.preventDefault &&
                a.preventDefault();
            if (!elmed$$module$synpdf) break;
            var d = yubchk$$module$synpdf ? (typeof getYouTubeCurrentTime$$module$synpdf === "function" ? getYouTubeCurrentTime$$module$synpdf() : elmed$$module$synpdf.getCurrentTime()) : elmed$$module$synpdf.currentTime;
            playPause2$$module$synpdf(!0, d);
            break;
        // case "f":
        //     $("#btns").click();
        //     break;
        case "h":
            $("#help").toggleClass("showhlp");
            break;
        // case "l":
        //     $("#lncsr").click();
        //     break;
        // case "m":
        //     $("#menu").toggle();
        //     break;
        case "+":
        case "=":
            setSpeed$$module$synpdf(1);
            break;
        case "-":
            setSpeed$$module$synpdf(-1);
            break;
        // case "Escape":
        //     $("#menu, #saveDlg").toggle(!1);
        //     $("#help").toggleClass("showhlp", !1);
        //     break;
        // case "r":
        //     disableScrollingCheck = 1;
        //     initialScrollTop = window.scrollY;
        //     element = document.getElementById('notation');
        //     element.style.overflowY = 'visible';
        //     element.style.overflowX = 'visible';
        //     deMetriek$$module$synpdf = JSON.parse(localStorage.getItem('jsonString'));
        //     setPagenum$$module$synpdf(opt$$module$synpdf.pagenum);
        //     break;


        default:
            c = 0
    }
    if (opt$$module$synpdf.synbox && msc_wz$$module$synpdf && !c) {
        switch (b) {
            case "b":
            case "B":
                msc_wz$$module$synpdf.keySync('b');
                break;
            // case "w":
            //     saveTiming$$module$synpdf();
            //     break;
            case "Backspace":
                resetTiming$$module$synpdf();
                break;
            case "g":
            case "G":
                msc_wz$$module$synpdf.removeRepeat(repMaten$$module$synpdf.length - 1)
        }
        a.preventDefault();
        msc_wz$$module$synpdf.showSyncInfo()
    }
}

function arrbuf2str$$module$synpdf(a) {
    a = new Uint8Array(a);
    for (var b = "", c = 0; c < a.length; ++c) b += String.fromCharCode(a[c]);
    return b
}

function str2arrbuf$$module$synpdf(a) {
    for (var b = new ArrayBuffer(a.length), c = new Uint8Array(b), d = 0; d < a.length; d++) c[d] = a.charCodeAt(d);
    return b
}

function bin2txt$$module$synpdf(a) {
    a = arrbuf2str$$module$synpdf(a);
    a = window.btoa(a);
    for (var b = [], c = 0; c <= a.length;) b.push(a.substr(c, 150)), c += 150;
    return '["' + b.join('",\n"') + '"]'
}

function txt2pdf$$module$synpdf(a) {
    a = a.join("");
    a = window.atob(a);
    return str2arrbuf$$module$synpdf(a)
}

function saveTiming$$module$synpdf() {
    function a(a) {
        for (var b = 0; a.length > b;) {
            b = a.indexOf(",", b + 90);
            if (-1 == b) break;
            a = a.slice(0, b + 1) + "\n" + a.slice(b + 1)
        }
        return a
    }
    var b = 'pdf_file = "' + pdfFnm$$module$synpdf + '";\n';
    var localBackup = $(this).attr("id") === 'download-sync';
    var includePdf = opt$$module$synpdf.wpdf && !localBackup;
    if (includePdf && pdfDoc$$module$synpdf && !pdfData$$module$synpdf) pdfDoc$$module$synpdf.getData().then((a) => {
        pdfData$$module$synpdf = a;
        saveTiming$$module$synpdf.call(this)
    });
    else {
        var c = includePdf && pdfData$$module$synpdf ? "pdf_data = " + bin2txt$$module$synpdf(pdfData$$module$synpdf) +
            ";\n" : "";
        c = includePdf && jpgData$$module$synpdf ? "jpg_data = " + bin2txt$$module$synpdf(jpgData$$module$synpdf) + ";\n" : c;
        var d = 'media_file = "' + (yubchk$$module$synpdf ? "" : mediaFnm$$module$synpdf) + '";\n';
        var e = "msc_tracks = " + (msc_tracks$$module$synpdf ? JSON.stringify(msc_tracks$$module$synpdf) : '""') + ";\n";
        var f = "undefined" != typeof msc_credits$$module$synpdf ? "msc_credits = " + JSON.stringify(msc_credits$$module$synpdf) + ";\n" : "";
        var g = "offset_js = " + offset$$module$synpdf.toFixed(2) + ";\n";
        var exportOptions = Object.assign({}, opt$$module$synpdf, { synbox: 0, lastSynced: lastSynced$$module$synpdf });
        var p = a("opt = " + JSON.stringify(exportOptions) + ";\n");
        var m = annots$$module$synpdf.length ? "annots = " + JSON.stringify(annots$$module$synpdf) + ";\n" : "";
        var n = lpRec$$module$synpdf.loopBtn ? "lpRec = " + JSON.stringify(lpRec$$module$synpdf) + ";\n" : "";
        var l = a("times_arr = " + JSON.stringify(deTijden$$module$synpdf) + ";\n");
        var h = a("metric_arr = " + JSON.stringify(deMetriek$$module$synpdf) + ";\n");
        var k = a("adv_settings = " + JSON.stringify(adv_parms$$module$synpdf) +
            ";\n");
        l = '//########################################\n//# This page contains score data, timing data and the media file path. Save it as a javascipt file in\n//# the same folder as synpdf.html. Synpdf preloads score and media when it is opened with the\n//# file name as parameter in the url, for example: http://your.domain.org/synpdf.html?file_name.js\n//# Also works locally with file:///path/to/synpdf.html?file_name.js\n//# **** You may have to correct the path to the media file below! (media_file="...";) ****\n//########################################\n//#\n' +
            (b + d + e + f + g + p + m + n + l + k + h + c + "\n");
        var r = !localBackup && $("#drpuse").prop("checked") ? "data:text/plain;charset=utf-8;base64," + btoa(unescape(encodeURIComponent(l))) : "";
        !localBackup && $("#drpuse").prop("checked") ? ($("#err").text(""), Dropbox.save(r, scoreFnm$$module$synpdf + ".js", {
            success: function () {
                $("#err").text('"' + scoreFnm$$module$synpdf + '.js" saved to your Dropbox.\n')
            },
            progress: function (a) { },
            cancel: function () { },
            error: function (a) {
                $("#err").text("Error: " + a + "\n");
                $("#err").append("fnm: " + scoreFnm$$module$synpdf + ", len: " + r.length + "\n")
            }
        })) : ["save", "download-sync"].includes($(this).attr("id")) ?
            downloadSyncFile$$module$synpdf(l) : ($("#saveDlg pre").text(l), $("#saveDlg").css("display", "block"))
    }
}

function downloadSyncFile$$module$synpdf(text) {
    var url = URL.createObjectURL(new Blob([text], { type: 'text/javascript;charset=utf-8' }));
    var link = document.createElement('a');
    link.href = url;
    link.download = (scoreFnm$$module$synpdf || 'yubsync').replace(/\.pdf$/i, '') + '.js';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
}

function resetTiming$$module$synpdf() {
    $(this).blur(); - 1 != lastSynced$$module$synpdf && (lastSynced$$module$synpdf = detix$$module$synpdf - 1, msc_wz$$module$synpdf.startSync())
    window.YubSyncProgress?.save();
}

function get_file$$module$synpdf(a, b) {
    var c = new XMLHttpRequest;
    c.open("GET", a, !0);
    c.responseType = "text";
    c.onload = function (a) {
        $("#err").append("preload loaded.\n");
        b(c.response)
    };
    c.onerror = function (a) {
        $("#wait,#err").append("preload failed.\n")
    };
    c.send()
}


let jsonString = [];
function evalPreload$$module$synpdf(a) {
    var b = a.match(/^\s*[\w]+\s*=\s*/mg),
        c = a.split(/^\s*[\w]+\s*=\s*/mg);
    b.forEach(function (a, b) {
        a = a.replace(/\s*=\s*/, "");
        b = c[b + 1].replace(/;?\s*$/, "");
        b = JSON.parse(b);
        switch (a) {
            case "pdf_file":
                const hostname = window.location.hostname;
                pdf_file$$module$synpdf = (hostname === "localhost" ? "../../pdfs/" : "../pdfs/") + b;
                console.log(pdf_file$$module$synpdf);
                break;
            case "media_dir":
                media_dir$$module$synpdf = b;
                break;
            case "media_file":
                media_file$$module$synpdf = b;
                break;
            case "msc_credits":
                msc_credits$$module$synpdf = b;
                break;
            case "msc_tracks":
                msc_tracks$$module$synpdf = b;
                break;
            case "offset_js":
                offset_js$$module$synpdf =
                    b;
                break;
            case "opt":
                opt$$module$synpdf = b;
                break;
            case "annots":
                annots$$module$synpdf = b;
                break;
            case "lpRec":
                lpRec$$module$synpdf = b;
                break;
            case "times_arr":
                times_arr$$module$synpdf = b;
                break;
            case "metric_arr":
                metric_arr$$module$synpdf = b; // in the future set b to whatever variable will have the cxsbxs array and it will use that instead.
                jsonString = JSON.stringify(b);
                localStorage.setItem('jsonString', jsonString);
                break;
            case "pdf_data":
                pdf_data$$module$synpdf = b
        }
    })
}


async function evalPreloadNoFile(pieceId) {
    try {
        // Fetch times_arr from your PHP endpoint
        const response = await fetch(`./get_times_arr.php?piece_id=${encodeURIComponent(pieceId)}`);
        if (!response.ok) {
            throw new Error(`Failed to fetch times_arr. Status: ${response.status}`);
        }
        const timesArrData = await response.json();

        // Set default values for all other variables
        pdf_file$$module$synpdf = `${window.location.hostname === "localhost" ? "../../pdfs/" : "../pdfs/"}${pieceId}.pdf`;
        media_file$$module$synpdf = ""; // Default empty
        msc_tracks$$module$synpdf = ""; // Default empty
        offset_js$$module$synpdf = 0; // Default offset
        opt$$module$synpdf = {}; // Default empty options
        lpRec$$module$synpdf = {}; // Default empty lpRec
        times_arr$$module$synpdf = timesArrData; // Set from the PHP response
        adv_settings$$module$synpdf = {}; // Default empty advanced settings
        metric_arr$$module$synpdf = []; // Default empty metric array

        console.log("Preload data set:", {
            pdf_file: pdf_file$$module$synpdf,
            times_arr: times_arr$$module$synpdf,
        });

    } catch (error) {
        console.error("Error in evalPreload$$module$synpdf:", error);
        $("#err").text(`Error loading preload data: ${error.message}`);
    }
}

//REPLACE PRELOAD WITH MYSQL DATABASE VIA PHP
function getPreloadFromDB() {
    return new Promise((resolve, reject) => {
        $.ajax({
            url: 'get_preload.php',
            success: function (response) {
                try {
                    response = JSON.parse(response); // Parse the JSON string
                } catch (error) {
                    console.error('Error parsing JSON:', error);
                }
                resolve(response);
            },
            error: function (error) {
                reject(error);
            }
        });
    });
}

function fetchDataFromDB() {
    return getPreloadFromDB()
        .then(function (response) {
            // Return the response to be handled in the chain
            return response;
        })
        .catch(function (error) {
            // Handle any errors that occurred during the AJAX call
            console.error(error);
        });
}


function msc_preload$$module$synpdf(a) {
    initPreload$$module$synpdf();
    $("#err").text("");

    var b, c;
    var d = window.location.href.replace("?dl=0", "").split("?");

    // If a is provided, treat it as our 'query' part
    if (a) {
        d = ["", a];
    }

    // Extract the host if present
    if ((a = d[0].match(/:\/\/([^/:]+)/))) {
        var e = a[1];
    }

    // If there's a query string, process it
    if (d.length > 1) {
        d = d[1].split("&");

        for (c = 0; c < d.length; c++) {
            var f = d[c].replace(/d:(\w{15}\/[^.]+\.)/, "https://dl.dropboxusercontent.com/s/$1");

            if ((a = f.match(/ln=([01])/))) {
                opt_url$$module$synpdf.lncsr = parseInt(a[1]);
            } else if ((a = f.match(/ip=(\d+.\d+.\d+.\d+)/))) {
                opt_url$$module$synpdf.ipadr = a[1];
            } else if ((a = f.match(/^d([\d.]+)$/))) {
                opt_url$$module$synpdf.delay = parseFloat(a[1]);
            } else if ((a = f.match(/^mmin=([\w,]*)$/))) {
                opt_url$$module$synpdf.mmin = a[1];
            } else if ((a = f.match(/^trks=(.*)$/))) {
                msc_tracks$$module$synpdf = a[1].split(",");
            } else if ((a = f.match(/^mdir=(.*)$/))) {
                media_dir$$module$synpdf = a[1];
            } else if (f.match(/ip=host/) && e) {
                opt_url$$module$synpdf.ipadr = e;
            } else if (f === "mstr") {
                opt_url$$module$synpdf.mstr = 1;
            } else if (f === "nomed") {
                opt_url$$module$synpdf.nomed = 1;
                opt_url$$module$synpdf.noplyr = 1;
            } else if (f === "playbtn") {
                opt_url$$module$synpdf.playbtn = 1;
            } else if ((a = f.match(/cnt=([\d-]+)/))) {
                opt_url$$module$synpdf.bpmsr = a[1];
            } else if (f === "nosm") {
                hasSmooth$$module$synpdf = false;
            } else if (f === "fullmenu") {
                fullmenu$$module$synpdf = 1;
            } else if (f === "hrz") {
                opt_url$$module$synpdf.hrz = "hrz";
            } else if (f === "hrzleft") {
                opt_url$$module$synpdf.hrz = "left";
            } else {
                b = f;
            }

            // Check for PDF or JPG
            if (/\.(pdf|jpg)$/.test(b)) {
                pdf_file$$module$synpdf = b;
                b = "";
            }

            // Check for audio/video
            if (/\.(ogg|mp3|mp4|webm)$/.test(b)) {
                media_file$$module$synpdf = b;
                b = "";
            }
        }
    }

    // If there's at least one file to load, show the loader
    if (b || pdf_file$$module$synpdf) {
        $("#wait").html("Loading ...");
        $("#wait").toggle(true);
    }

    // If we already have needed files or tracks, just check preload
    if (
        pdf_file$$module$synpdf ||
        media_file$$module$synpdf ||
        (msc_tracks$$module$synpdf && !b)
    ) {
        msc_check_preload$$module$synpdf();
    } else if (b) {
        // If it's a Dropbox link, append download param
        if (b.indexOf("dropbox.com") >= 0) {
            b += "?dl=1";
        }
        get_file$$module$synpdf(b, function (a) {
            evalPreload$$module$synpdf(a);
            msc_check_preload$$module$synpdf();
        });
    }

    return b || pdf_file$$module$synpdf || media_file$$module$synpdf || msc_tracks$$module$synpdf;
}

function msc_check_preload$$module$synpdf() {
    if (0 == playLstIx$$module$synpdf && play_list$$module$synpdf) $("body").trigger("play_end");
    else {
        for (var a in opt_url$$module$synpdf) opt$$module$synpdf[a] = opt_url$$module$synpdf[a];
        for (var b in opt_default$$module$synpdf) opt$$module$synpdf[b] = b in opt$$module$synpdf ? opt$$module$synpdf[b] : opt_default$$module$synpdf[b];
        metric_arr$$module$synpdf && (deMetriek$$module$synpdf = metric_arr$$module$synpdf, schaalMetriek$$module$synpdf());
        adv_settings$$module$synpdf && (adv_parms$$module$synpdf =
            adv_settings$$module$synpdf);
        media_dir$$module$synpdf && pdf_file$$module$synpdf && (pdf_file$$module$synpdf = media_dir$$module$synpdf + pdf_file$$module$synpdf);
        pdfFnm$$module$synpdf = pdf_file$$module$synpdf;
        pdf_data$$module$synpdf ? (a = txt2pdf$$module$synpdf(pdf_data$$module$synpdf), readPdf$$module$synpdf(a, "pdfbin")) : jpg_data$$module$synpdf ? (a = txt2pdf$$module$synpdf(jpg_data$$module$synpdf), readPdf$$module$synpdf(a, "jpgbin")) : pdf_file$$module$synpdf && readPdf$$module$synpdf(pdf_file$$module$synpdf, "url");
        offset_js$$module$synpdf && (offset$$module$synpdf = offset_js$$module$synpdf);
        media_file$$module$synpdf && !opt$$module$synpdf.nomed && (media_dir$$module$synpdf && (media_file$$module$synpdf = media_dir$$module$synpdf + media_file$$module$synpdf), setPlayer$$module$synpdf(media_file$$module$synpdf, media_file$$module$synpdf));
        msc_tracks$$module$synpdf && msc_tracks$$module$synpdf.length && (media_dir$$module$synpdf && (msc_tracks$$module$synpdf = msc_tracks$$module$synpdf.map(function (a) {
            return media_dir$$module$synpdf +
                a
        })), mixplayer$$module$mixer.init(msc_tracks$$module$synpdf, opt$$module$synpdf.hrz), hasMixer$$module$synpdf = 1);
        void 0 == msc_tracks$$module$synpdf && (lpRec$$module$synpdf.atag && (lpRec$$module$synpdf.atag.y -= 500, lpRec$$module$synpdf.btag.y -= 500), annots$$module$synpdf && annots$$module$synpdf.forEach(function (a) {
            return a.y -= 500
        }));
        opt$$module$synpdf.yubvid && !opt$$module$synpdf.nomed && setPlayer$$module$synpdf("", "");
        msc_credits$$module$synpdf && (a = msc_credits$$module$synpdf.reduce(function (a, b) {
            return a + b
        }),
            $("#credits").html(a));
        opt$$module$synpdf.no_menu && !fullmenu$$module$synpdf && ($("#sync").css("display", "none"), opt$$module$synpdf.btns = 0, $("body").on("contextmenu", function (a) {
            a.preventDefault()
        }));
        resetIntf$$module$synpdf(!1)
    }
}

function schaalMetriek$$module$synpdf() {
    var a = deMetriek$$module$synpdf[0],
        b = 1;
    null == a ? (a = opt$$module$synpdf.pagewd, b = a / 1E3) : deMetriek$$module$synpdf[0] != opt$$module$synpdf.pagewd && (a = opt$$module$synpdf.pagewd, b = a / deMetriek$$module$synpdf[0]);
    deMetriek$$module$synpdf[0] = a;
    1 != b && deMetriek$$module$synpdf.forEach(function (a, d) {
        0 != d && (a.cxs.forEach(function (a) {
            a.cs.forEach(function (c, d) {
                return a.cs[d] = c * b
            });
            if (Array.isArray(a.csl)) a.csl = a.csl.map(function (y) { return y * b; });
            if (Array.isArray(a.csr)) a.csr = a.csr.map(function (y) { return y * b; });
            if (Array.isArray(a.restSplitXs)) a.restSplitXs = a.restSplitXs.map(function (x) { return x * b; });
            if (Array.isArray(a.tacetXs)) a.tacetXs = a.tacetXs.map(function (x) { return x * b; });
            a.xs.x1 *= b;
            a.xs.x2 *= b
        }), a.bxs.forEach(function (a) {
            a.forEach(function (c, d) {
                return a[d] = c * b
            })
        }))
    })
}

// Geometry corrections reuse the rendered PDF canvases and the existing player.
// knip/addDummySys generate placeholder timings, so retain the caller's exact array.
function refreshMetricGeometry$$module$synpdf() {
    var timings = deTijden$$module$synpdf;
    deTijden$$module$synpdf = [];
    deMaten$$module$synpdf = [];
    Cs$$module$synpdf = [];
    pageStfIx$$module$synpdf = [];
    try {
        document.querySelectorAll('#notation canvas[data-pdf-page]').forEach(function (canvas) {
            var page = deMetriek$$module$synpdf[Number(canvas.dataset.pdfPage)];
            knip$$module$synpdf(canvas, page, Number(canvas.dataset.pageOffset));
            pageStfIx$$module$synpdf.push(Cs$$module$synpdf.length);
            Cs$$module$synpdf = Cs$$module$synpdf.concat(page.cxs);
        });
        if (Cs$$module$synpdf.length && deMaten$$module$synpdf.length) addDummySys$$module$synpdf();
    } finally {
        deTijden$$module$synpdf = timings;
    }
    maatStrepen$$module$synpdf();
    xcurprev$$module$synpdf = ycurprev$$module$synpdf = -1;
    msc_wz$$module$synpdf.drawRepTokens();
}

function resetIntf$$module$synpdf(a) {
    for (var b in opt_url$$module$synpdf) opt$$module$synpdf[b] = opt_url$$module$synpdf[b];
    opt$$module$synpdf.ipadr && webSokOpen$$module$synpdf(opt$$module$synpdf.ipadr);
    //Commenting out below - We don't need space for buttons since player is to the side.
    //opt$$module$synpdf.media_height && $("#buttons").css("left" == opt$$module$synpdf.hrz ? "width" : "height", opt$$module$synpdf.media_height);
    opt$$module$synpdf.mmin && !fullmenu$$module$synpdf && opt$$module$synpdf.mmin.split(",").forEach(function (a) {
        return $("#" + a).toggle(0)
    });
    hasMixer$$module$synpdf && (opt$$module$synpdf.spdctl =
        0, opt$$module$synpdf.speed = 1, setSpeed$$module$synpdf(0), document.getElementById("spdctl").disabled = !0);
    for (b in opt$$module$synpdf) {
        a = $("#" + b);
        var c = a.attr("type");
        "checkbox" == c && a.prop("checked", opt$$module$synpdf[b]);
        "number" == c && a.val(opt$$module$synpdf[b])
    }
    //toggleBtns$$module$synpdf();
    syncChk$$module$synpdf();
    hideSpeedChk$$module$synpdf();
    $("#sync, #medbts, #err").css("visibility", "visible");
    $(window).off("resize").on("resize", doResize$$module$synpdf);
    playLstIx$$module$synpdf && keyDown$$module$synpdf({
        key: " "
    })
}

function logerr$$module$synpdf(a) {
    $("#err").append(a + "\n")
}

function webSokOpen$$module$synpdf(a) {
    sok$$module$synpdf ? logerr$$module$synpdf("websocket already open") : (sok$$module$synpdf = new WebSocket("ws://" + a + ":8091/"), sok$$module$synpdf.onmessage = function (a) {
        "master" == a.data ? $("#mbar").css("background", "rgba(255,0,0,0.2)") : playPause$$module$synpdf(a.data, 100 * opt$$module$synpdf.delay)
    }, sok$$module$synpdf.onerror = function (a) {
        logerr$$module$synpdf("socket error (server inaccessible?)");
        sok$$module$synpdf = null
    }, sok$$module$synpdf.onopen = function (a) {
        $("#mbar").css("background",
            "rgba(0,255,0,0.2)");
        opt$$module$synpdf.mstr && sok$$module$synpdf.send("master");
        logerr$$module$synpdf("connection opened")
    }, sok$$module$synpdf.onclose = function (a) {
        $("#mbar").css("background", "");
        logerr$$module$synpdf("connection closed: " + a.code);
        sok$$module$synpdf = null
    })
}

function checkMenu$$module$synpdf(a) {
    a = $(this).attr("type");
    var b = $(this).attr("id");
    if (opt$$module$synpdf.advncd && !$(this)[0].reportValidity()) $(this).val(opt$$module$synpdf[b]);
    else {
        var c = opt$$module$synpdf.pagenum;
        "checkbox" == a && (opt$$module$synpdf[b] = $(this).prop("checked"));
        "number" == a && (opt$$module$synpdf[b] = $(this).val());
        switch (b) {
            // case "btns":
            //     toggleBtns$$module$synpdf();
            //     break;
            case "spdctl":
            case "nodash":
                hideSpeedChk$$module$synpdf();
                break;
            case "drmpl":
                opt$$module$synpdf.drmpl = parseFloat(opt$$module$synpdf.drmpl);
                resizePdfSyn$$module$synpdf();
                break;
            case "drmpl2":
                opt$$module$synpdf.drmpl2 = parseFloat(opt$$module$synpdf.drmpl2);
                resizePdfSyn$$module$synpdf();
                break;
            case "eerst":
            case "sysprf":
                resizePdfSyn$$module$synpdf();
                break;
            case "skipn":
            case "seln":
                resizePdfSyn$$module$synpdf();
                break;
            case "synbox":
                syncChk$$module$synpdf();
                $(this).blur();
                break;
            case "noplyr":
                setNotationHeight$$module$synpdf();
                sendMsg$$module$synpdf(opt$$module$synpdf[b] ? "hide_player" : "show_player");
                break;
            case "lncsr":
                msc_wz$$module$synpdf && msc_wz$$module$synpdf.time2x(msc_wz$$module$synpdf.cursorTime);
                break;
            case "impbox":
                toggleScoreBtn$$module$synpdf();
                break;
            case "onestf":
                resizePdfSyn$$module$synpdf();
                break;
            case "advncd":
                if (!msc_wz$$module$synpdf) break;
                $(".mexp").toggle(opt$$module$synpdf[b]);
                $(".mnrm").toggle(!opt$$module$synpdf[b]);
                $("#snclbl").toggle(!opt$$module$synpdf[b]);
                if (!opt$$module$synpdf.advncd) {
                    schakelParms$$module$synpdf(opt$$module$synpdf.pagenum, -1);
                    elmed$$module$synpdf.currentTime = deTijden$$module$synpdf[page2msr$$module$synpdf(opt$$module$synpdf.pagenum)].t;
                    resizePdfSyn$$module$synpdf();
                    break
                }
                opt$$module$synpdf.pagenum = getPage$$module$synpdf(demix$$module$synpdf);
            case "pagenum":
                setPagenum$$module$synpdf(c);
                break;
            case "annot":
                $(".ant").toggleClass("annmov", opt$$module$synpdf[b]);
                break;
            case "zwgrens":
            case "voorna":
            case "mtdrmpl":
            case "dx":
                resizePdfSyn$$module$synpdf();
                break;
            case "fscr":
                setFullscreen$$module$synpdf();
                break;
            case "fixwd":
                resizePdfSyn$$module$synpdf()
        }
    }
}

// function toggleBtns$$module$synpdf() {
//     $("#medbts").css("display", opt$$module$synpdf.btns ? "inline" : "none");
//     $("#err").css("display", opt$$module$synpdf.btns ? "block" : "none");
//     document.getElementById("btns").checked = !!opt$$module$synpdf.btns;
//     setNotationHeight$$module$synpdf()
// }

function hideSpeedChk$$module$synpdf() {
    var a = $("#spdctl").prop("checked");
    $("#spdlbl").css("display", a ? "block" : "none");
    $("#rollijn").toggleClass("dashed", !opt$$module$synpdf.nodash)
}


function syncChk$$module$synpdf() {
    // Check if the synchronization module is available
    if (msc_wz$$module$synpdf && !startSyncOnLoad$$module$synpdf) {
        // Keep the measure and offset visible during both recording and review.
        $("#sync_out").toggle(true);
        $(".reptkn").toggle(!!opt$$module$synpdf.synbox);
        // Commenting out toggle of advanced mode
        // $("#lm").toggle(!opt$$module$synpdf.synbox);

        // // Commenting out these so at end of sync we don't display menu for no reason
        // if (opt$$module$synpdf.advncd) {
        //     $(".mexp").toggle(!opt$$module$synpdf.synbox);
        // } else {
        //     $(".mnrm").toggle(!opt$$module$synpdf.synbox);
        // }
        //
        // Determine action based on the sync box state
        if (opt$$module$synpdf.synbox) {
            // If sync is enabled:
            // 1. Show synchronization information
            // 2. Start the synchronization process
            msc_wz$$module$synpdf.startSync();
            msc_wz$$module$synpdf.showSyncInfo();
        } else if (!deTijden$$module$synpdf.at(-1)?.end) {
            //If sync is disabled without an explicit ending...
            //Don't push more filler timestamps if we haven't synced anything and there are already timestamps.
            if (lastSynced$$module$synpdf === -1 && deTijden$$module$synpdf.length > 0) {
                return;
            } else {
                // Add filler timestamps for measures that haven't been synced yet
                for (var a = lastSynced$$module$synpdf + 1; a < deMaten$$module$synpdf.length; ++a) {
                    deTijden$$module$synpdf.push({
                        t: a > 0 ? deTijden$$module$synpdf[a - 1].t + 2 : 0, // Increment timestamp by 2 or start at 0
                        mix: a // Assign measure index
                    });
                }
            }
        }
    }
}


function doResize$$module$synpdf() {
    var a = $("body").prop("clientWidth");
    a == bodyWidth$$module$synpdf ? msc_wz$$module$synpdf && msc_wz$$module$synpdf.setTmargin() : (bodyWidth$$module$synpdf = a, clearTimeout(resizeTimer$$module$synpdf), resizeTimer$$module$synpdf = setTimeout(function () {
        resizePdfSyn$$module$synpdf()
    }, 200))
}

function loaddrop$$module$synpdf() {
    var a = Dropbox.createChooseButton({
        success: readDbxFile$$module$synpdf,
        cancel: function () { },
        linkType: "preview",
        multiselect: !1,
        extensions: [".pdf", ".txt", ".js", ".jpg"]
    }),
        b = Dropbox.createChooseButton({
            success: function (a) {
                readMedia$$module$synpdf("dbx", a)
            },
            cancel: function () { },
            linkType: "preview",
            multiselect: !1,
            extensions: [".ogg", ".mp3", ".webm", ".mp4"]
        });
    $("#pdffile").append(a);
    $("#mediafile").append(b)
}

function dropuse$$module$synpdf() {
    function a(a) {
        $("#drpuse").prop("checked", !a);
        $("#drpuse").attr("disabled", a);
        $("#drplbl").css("color", a ? "#aaa" : "#000")
    }
    if ("undefined" == typeof Dropbox) a(!0), $.ajax({
        url: "https://www.dropbox.com/static/api/2/dropins.js",
        dataType: "script",
        cache: !0
    }).done(function () {
        a(!1);
        Dropbox.init({
            appKey: "ckknarypgq10318"
        });
        loaddrop$$module$synpdf();
        dropuse$$module$synpdf()
    });
    else {
        var b = $("#drpuse").prop("checked");
        $(".dropbox-dropin-btn").css("display", b ? "inline-block" : "none");
        $("#fknp, #mknp").css("display", b ? "none" : "inline-block")
    }
}

function addtips$$module$synpdf() {
    $("#snclbl").attr("title", "enter synchronization mode and show the submenu");
    $("#implbl").attr("title", "import timing data from another preload file into this document");
    $("#save, #show").attr("title", "save timing data, file URL's and menu settings in a preload file");
    $("#reset").attr("title", "clear timing data in the current and subsequent measures.\nposition cursor to previous measure.");
    $("#spdlbl").attr("title", "change the play back speed of the media");
    $("#l1").attr("title",
        "show/hide the file browse buttons at the top left corner of the page");
    $("#l2").attr("title", "show/hide the light red line that moves within the currently playing staff");
    $("#l3").attr("title", "show/hide the speed setting");
    $("#l6").attr("title", "Fix horizontal width of the score to 1000 pixels.\nAll advanced parameters are preset to values that work best with this width.\nIf you uncheck this item you will probably have to change some parameters\n(like dx and some thresholds)");
    $("#l8").attr("title",
        "when the average blackness of a horizontal line is above this number\nit is treated as a staff line");
    $("#l9").attr("title", "only the first quarter of the document is scanned for staff lines (normally it is the last quarter)");
    $("#lc").attr("title", "include the whole pdf document in the preload file when saving\n(normally only the URL is saved)");
    $("#ld").attr("title", "show/hide the dashed line to which the currently playing staff is aligned");
    $("#le").attr("title", "discards the given number of systems at the top of the first page (use for bogus sytems)");
    $("#lf").attr("title", "stronger preference for clustering of staves into systems");
    $("#lg").attr("title", "allows setting of two loopmarks (use long click to position the marks)");
    $("#lh").attr("title", "completely disable grouping of staves into systems.");
    $("#lj").attr("title", "save a preload file that hides the menu for the user");
    $("#lk").attr("title", "lower this number to force clustering of staves into systems, increase this number to avoid clustering");
    $("#ll").attr("title", "select a particular system on each page (to focus on an instrument in conductor scores), zero means no selection");
    $("#lm").attr("title", "show advanced settings");
    $("#ln").attr("title", "shows a count in dialog before starting play back");
    $("#lo").attr("title", "annotation mode: a long click/tap adds an annotation where you can enter (html formatted) text");
    $("#lp").attr("title", "enter/exit full sreen mode");
    $("#lq").attr("title", "pixel values (0-255) below this number are treated as black.\nonly applies when searching for bar lines.");
    $("#lr").attr("title", "fraction (0-1) of maximum whiteness before and after a bar line.\n(lower number -> more bar lines)");
    $("#ls").attr("title", "fraction (0-1) of maximum blackness that a bar line should have\n(lower number -> more potential bar lines)");
    $("#lt").attr("title", "the distance in pixels where whiteness (before/after barline) is measured");
    $("#lu").attr("title", "absolute change in blackness (0-255) above which the begin/end of a staff is assumed.");
    $("#lv").attr("title", "save settings, synchronization timing and (optionally) pdf data to a preload file")
}

function hideMenu$$module$synpdf() {
    // Always keep menu open now that it is stripped
    //$("#menu").toggle(!1);

    doReadPdf$$module$synpdf && (resizePdfSyn$$module$synpdf(), doReadPdf$$module$synpdf = 0)
}

function hideMenuHelp$$module$synpdf(a) {
    //changing below so menu can stay open - it was messing with kliklang
    //var b = "none" != $("#menu").css("display") || $("#help").hasClass("showhlp");
    var b = $("#help").hasClass("showhlp");
    b ? ($("#help").toggleClass("showhlp", !1), setTimeout(hideMenu$$module$synpdf, 0)) : a && keyDown$$module$synpdf({
        key: " "
    });
    return b
}

function setFullscreen$$module$synpdf() {
    var a = document.body,
        b = a.requestFullscreen || a.mozRequestFullScreen || a.webkitRequestFullscreen,
        c = document.exitFullscreen || document.mozCancelFullScreen || document.webkitExitFullscreen;
    b && c && (opt$$module$synpdf.fscr ? b.call(a) : c.call(document))
}
$(document).ready(function () {
    deNot$$module$synpdf = document.getElementById("notation");
    SystemAlignment.watch(deNot$$module$synpdf, preserve => msc_wz$$module$synpdf?.setTmargin(null, preserve));
    hasSmooth$$module$synpdf = CSS.supports("scroll-behavior", "smooth");
    bodyWidth$$module$synpdf = $("body").prop("clientWidth");
    msc_preload$$module$synpdf() || resetIntf$$module$synpdf(!0);
    $("body").keydown(keyDown$$module$synpdf);
    $("#buttons, #sync").keydown(function (a) {
        " " == a.key && a.stopPropagation()
    });
    $("#buttons").on("mousedown touchstart", msc_shift$$module$synpdf);
    // File button now has file as correct parameter 
    $("#fknp").on('change', function () {
        const file = this.files[0];
        if (file) {
            readLocalFile$$module$synpdf(file);
        } else {
            $("#err").text("No file selected.");
        }
    });
    $("#mknp").change(function () {
        readMedia$$module$synpdf("btn", [])
    });
    $("#yknp").click(readMediaYub$$module$synpdf);
    $("#yubid").keydown(function (a) {
        a.stopPropagation()
    });
    $("input[type=number]").keydown(function (a) {
        a.stopPropagation()
    });
    // Not needed
    // $("#yubuse").change(medbtnSwitch$$module$synpdf);
    //hide yublbl but keep it checked for functionality since always use youtube
    $("#yubuse").prop("checked", true);
    $("#yublbl").hide();
    $("#drpuse").click(dropuse$$module$synpdf);
    $("#notation").mousedown(function (a) {
        hideMenuHelp$$module$synpdf(a.clientX < this.clientWidth)
    });
    $("#knop").click(function () {
        keyDown$$module$synpdf({
            key: " "
        });
        $(this).blur()
    });
    $("#spdlbl").submit(function (a) {
        a.preventDefault();
        setSpeed$$module$synpdf(2);
        $("#speed").blur();
    });
    $("#speed").change(function () {
        setSpeed$$module$synpdf(2)
    });
    $("#save").click(saveTiming$$module$synpdf);
    $("#show").click(saveTiming$$module$synpdf);
    $("#reset").click(resetTiming$$module$synpdf);
    $("#saveDlg #saveok").click(function () {
        $("#saveDlg").toggle()
    });
    $("#loop").click(setLoop$$module$synpdf);
    $("#sync_out * input").change(checkMenu$$module$synpdf);
    $("#menu * input").change(checkMenu$$module$synpdf);
    $(".mexp").toggle(!1);
    // $("#mbar").click(function(a) {
    //     "none" == $("#menu").css("display") ? (doReadPdf$$module$synpdf = 0, $("#menu").toggle(!0)) : hideMenu$$module$synpdf()
    // });
    // adding this to show menu by default
    $("#menu").show();
    $(window).resize(function () {
        msc_wz$$module$synpdf && msc_wz$$module$synpdf.setTmargin()
    });
    addtips$$module$synpdf();
    $("body").on("fullscreenchange webkitfullscreenchange mozfullscreenchange",
        function () {
            var a = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement;
            $("#fscr").prop("checked", null != a)
        });
    $("body").on("play_end", function () {
        !play_list$$module$synpdf || playLstIx$$module$synpdf >= play_list$$module$synpdf.length || (msc_preload$$module$synpdf(play_list$$module$synpdf[playLstIx$$module$synpdf]), playLstIx$$module$synpdf += 1)
    });
    window.addEventListener("message", function (a) {
        if (handleYouTubeSpeedBridgeMessage$$module$synpdf(a)) return;
        if (a.origin !== window.location.origin) return;
        if (typeof a.data !== 'string') return;
        "play" == a.data && keyDown$$module$synpdf({
            key: " "
        });
        a.data.startsWith("key=") &&
            (a = a.data.match(/^key=(.+)$/)) && keyDown$$module$synpdf({
                key: a[1]
            })
    });
    //Adding Line Threshold control SET and GET
    let drmplValue = parseFloat($('#menu input#drmpl').get(0).value);

    Object.defineProperty(opt$$module$synpdf, 'drmpl', {
        get: function () {
            return drmplValue;
        },
        set: function (newValue) {
            drmplValue = newValue;
            $('#menu input#drmpl').get(0).value = newValue;
        }
    });
    //Adding Cluster Threshold control SET and GET
    let drmpl2Value = parseFloat($('#menu input#drmpl2').get(0).value);

    Object.defineProperty(opt$$module$synpdf, 'drmpl2', {
        get: function () {
            return drmpl2Value;
        },
        set: function (newValue) {
            drmpl2Value = newValue;
            $('#menu input#drmpl2').get(0).value = newValue;
        }
    });
    //Adding Barline Threshold control SET and GET
    let mtdrmplValue = parseFloat($('#menu input#mtdrmpl').get(0).value);

    Object.defineProperty(opt$$module$synpdf, 'mtdrmpl', {
        get: function () {
            return mtdrmplValue;
        },
        set: function (newValue) {
            mtdrmplValue = newValue;
            $('#menu input#mtdrmpl').get(0).value = newValue;
        }
    });
});
var module$synpdf = {
    get media_file() {
        return media_file$$module$synpdf
    }
};
module$synpdf.keyDown = keyDown$$module$synpdf;
module$synpdf.tick = tick$$module$synpdf;

