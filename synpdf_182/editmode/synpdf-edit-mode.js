//~ Copyright (C) 2023-2025: Isaac Trapkus
//~ Revision: 182, Copyright (C) 2015-2023: Willem Vree, contributions Stéphane David.
//~ This program is free software; you can redistribute it and/or modify it under the terms of the
//~ GNU General Public License as published by the Free Software Foundation; either version 2 of
//~ the License, or (at your option) any later version.
//~ This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
//~ without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
//~ See the GNU General Public License for more details. <http://www.gnu.org/licenses/gpl.html>.

pdfjsLib.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';

function logerr$$module$mixer(a) {
    const err = document.getElementById("err");
    if (err) err.innerText += a + "\n";
}
var msc_VERSION$$module$synpdf = 182,
    opt$$module$synpdf, msc_credits$$module$synpdf, times_arr$$module$synpdf, offset_js$$module$synpdf, pdf_file$$module$synpdf, media_file$$module$synpdf, pdf_data$$module$synpdf, jpg_data$$module$synpdf, tix_lb$$module$synpdf, annots$$module$synpdf, lpRec$$module$synpdf, metric_arr$$module$synpdf, play_list$$module$synpdf, adv_settings$$module$synpdf, msc_tracks$$module$synpdf, media_dir$$module$synpdf, pdfDoc$$module$synpdf, pdfLoadingTask$$module$synpdf = null, pdfData$$module$synpdf, jpgData$$module$synpdf, nPage$$module$synpdf =
        1,
    Cs$$module$synpdf = [],
    times$$module$synpdf, tixlb$$module$synpdf, lbtix$$module$synpdf, ybplayer$$module$synpdf, yubchk$$module$synpdf = 0,
    pbrates$$module$synpdf = [],
    bodyWidth$$module$synpdf, opt_url$$module$synpdf = {},
    offset$$module$synpdf = 0,
    rendering$$module$synpdf = 0,
    doresize$$module$synpdf = 0,
    resizeTimer$$module$synpdf = -1,
    gFac$$module$synpdf, mediaFnm$$module$synpdf, pdfFnm$$module$synpdf, scoreFnm$$module$synpdf, tixlb_score$$module$synpdf, bottomSpace$$module$synpdf = 500,
    annot_fontpx$$module$synpdf = 32,
    touch_tb$$module$synpdf,
    touch_moved$$module$synpdf = 0,
    touchDev$$module$synpdf = void 0,
    dottedHeight$$module$synpdf = 30,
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
    metricPrecomputeInProgress$$module$synpdf = 0,
    metricPrecomputeToken$$module$synpdf = 0,
    foregroundRenderToken$$module$synpdf = 0,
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
        pagewd: 2000,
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
        advncd: 1,
        playbtn: 0,
        mmin: "",
        // Queued PDFs contain 2000px raster pages. Analyze them at native size;
        // reducing to 1000px can erase one-pixel barlines before CNN inference.
        fixwd: 2000,
        viewZoom: 0.5,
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
        dx: 1
        // Detection width and view zoom are global, never per-page scan parameters.
    };
window.onYouTubeIframeAPIReady = yubApiReady$$module$synpdf;

function initPreload$$module$synpdf() {
    //sets options to default//
    opt$$module$synpdf = Object.assign({}, opt_default$$module$synpdf);
    adv_parms$$module$synpdf = {};
    $("#yubuse").prop("checked", !1);
    $("#yvdlbl, #vidyub").css("display", "none");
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
    deMetriek$$module$synpdf = [opt$$module$synpdf.pagewd]
}

function disposePdfDocument$$module$synpdf(doc, loadingTask) {
    try {
        if (loadingTask && !loadingTask.destroyed && typeof loadingTask.destroy === "function") {
            Promise.resolve(loadingTask.destroy()).catch(function () {});
        } else if (doc && typeof doc.destroy === "function") {
            Promise.resolve(doc.destroy()).catch(function () {});
        }
    } catch (_err) { /* ignore cleanup errors */ }
}

function initGlobals$$module$synpdf() {
    foregroundRenderToken$$module$synpdf += 1;
    offset$$module$synpdf = 0;
    gFac$$module$synpdf = .1;
    if (typeof activeJpegBlobUrl$$module$synpdf === "string" && activeJpegBlobUrl$$module$synpdf) {
        try { URL.revokeObjectURL(activeJpegBlobUrl$$module$synpdf); } catch (_err) { /* ignore */ }
        activeJpegBlobUrl$$module$synpdf = null;
    }
    if (typeof disposePdfDocument$$module$synpdf === "function") {
        disposePdfDocument$$module$synpdf(pdfDoc$$module$synpdf, typeof pdfLoadingTask$$module$synpdf !== "undefined" ? pdfLoadingTask$$module$synpdf : null);
    }
    pdfDoc$$module$synpdf = {};
    if (typeof pdfLoadingTask$$module$synpdf !== "undefined") pdfLoadingTask$$module$synpdf = null;
    if (typeof window !== "undefined") {
        window.synpdfLastPageData = null;
        window.__lastFullScoreDebug = null;
        if (window.SynpdfCorrectionTools && typeof window.SynpdfCorrectionTools.clearDocumentBaselineState === "function") {
            try { window.SynpdfCorrectionTools.clearDocumentBaselineState(); } catch (_err) { /* ignore */ }
        }
        if (window.SynpdfBarlineDetection && typeof window.SynpdfBarlineDetection.releaseStandaloneRuntimes === "function") {
            try { window.SynpdfBarlineDetection.releaseStandaloneRuntimes(); } catch (_err) { /* ignore */ }
        }
    }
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
    metricPrecomputeInProgress$$module$synpdf = 0;
    metricPrecomputeToken$$module$synpdf += 1;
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
    var $oldCanvases = $("#notation canvas");
    if ($oldCanvases && typeof $oldCanvases.each === "function") {
        $oldCanvases.each(function () {
            if (this !== b) {
                this.width = 0;
                this.height = 0;
            }
        });
    }
    $("#notation").empty();
    this.atag = $('<div id="atag" style="display:none; position:absolute; color:red; margin-top:-1.5em; font-size:1.5em;"></div>');
    $("#notation").append(this.atag);
    this.btag = $('<div id="btag" style="display:none; position:absolute; color:red; margin-top:-1.5em; font-size:1.5em;"></div>');
    $("#notation").append(this.btag);
    b = $('<div id="rollijn" class="dashed"></div>');
    $("#notation").append(b);
    this.maatloper = $('<div class="demaat" style="display:none; background:#00d4ff; opacity:0.2; left:0px; top:0px; width:0px; height:0px"></div>');
    $("#notation").append(this.maatloper);
    this.times = a;
    this.tixlb = tixlb$$module$synpdf;
    this.cursorTime = 0;
    this.time_ix = d;
    var e = this;
    this.line = c;
    this.repcnt = this.msre = 1;
    this.tmargin = this.lastTix = this.lastSync = 0;
    this.setTmargin();
    this.sinfo = $("#sync_info");
    this.paused = !0;
    setTimeout(function () {
        // A refresh may replace this controller before its layout callback runs.
        if (msc_wz$$module$synpdf === e) e.setOffsetX();
    }, 0);
}
Wijzer$$module$synpdf.prototype.drawRepTokens = function () {
    function a(a, b, c) {
        var d = b[0],
            f = b[1],
            e = b[2],
            n = b[3];
        b = c[a] || 1;
        c[a] = b + 1;
        a = deMaten$$module$synpdf[a];
        d = a.x + d * a.w;
        e = $('<div class="reptkn">' + e + n + "</div>");
        e.css({
            top: a.y - 25 * b,
            left: d,
            position: "absolute",
            color: f
        });
        $("#notation").append(e)
    }
    var b = [],
        c = [];
    $(".reptkn").remove();
    repMaten$$module$synpdf.forEach(function (d) {
        a(d.jmp, d.tkj, b);
        void 0 != d.dst && a(d.dst, d.tkd, c)
    });
    $(".reptkn").toggle(!!opt$$module$synpdf.synbox)
};
Wijzer$$module$synpdf.prototype.setRepeat = function (a) {
    var b = repMaten$$module$synpdf[repMaten$$module$synpdf.length - 1];
    b && void 0 == b.dst ? (b.dst = a, b.tkd = [0, "red", "Repeat_", repMaten$$module$synpdf.length]) : (b = {}, repMaten$$module$synpdf.push(b), b.jmp = a, b.tkj = [.75, "blue", "Jump_", repMaten$$module$synpdf.length]);
    this.drawRepTokens()
};
Wijzer$$module$synpdf.prototype.setOffsetX = function () {
    this.xoffset = this.$cvs.offset().left;
    0 <= this.cursorTime && this.time2x(this.cursorTime);
    if (1 < lpRec$$module$synpdf.loopBtn) this.drawTags();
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
                if (a == xcurprev$$module$synpdf && c.y == ycurprev$$module$synpdf) break;
                xcurprev$$module$synpdf = a;
                document.getElementById('detix-box').innerHTML = `<h3>detix: ${detix$$module$synpdf}</h3>`;
                document.getElementById('demix-box').innerHTML = `<h3>demix: ${demix$$module$synpdf}</h3>`;
                b = this.maatloper[0].style;
                b.left = a + "px";
                b.top = c.y + "px";
                b.width = d + "px";
                b.height = c.h + "px";
                c.y != ycurprev$$module$synpdf && doeRol$$module$synpdf(c.y - this.tmargin, 0);
                ycurprev$$module$synpdf = c.y;
                opt$$module$synpdf.synbox && this.showSyncInfo();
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
Wijzer$$module$synpdf.prototype.x2time = function (a, b, c) {
    var d;
    for (d = 0; d < deMaten$$module$synpdf.length; ++d) {
        var e = deMaten$$module$synpdf[d];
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
                if (!msc_wz$$module$synpdf.paused) {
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
    if (opt$$module$synpdf.synbox) {
        this.paused && keyDown$$module$synpdf({
            key: " "
        });
        let currentTime = (yubchk$$module$synpdf ? elmed$$module$synpdf.getCurrentTime() : elmed$$module$synpdf.currentTime) - offset$$module$synpdf - .2;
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
        repMaten$$module$synpdf.length && repMaten$$module$synpdf[0].jmp == demix$$module$synpdf && (demix = repMaten$$module$synpdf.shift().dst, this.drawRepTokens());
        deTijden$$module$synpdf[detix].t = currentTime;
        deTijden$$module$synpdf[detix].mix = demix;
        this.time2x(currentTime);
        demix ==
            deMaten$$module$synpdf.length - 1 && (opt$$module$synpdf.synbox = 0, syncChk$$module$synpdf(), $("#synbox").prop("checked", !1), pauseer$$module$synpdf(), playPause2$$module$synpdf(!1, TOFF$$module$synpdf + offset$$module$synpdf))
    }
};
Wijzer$$module$synpdf.prototype.goMsre = function (a, b) {
    0 == deTijden$$module$synpdf.length || b.altKey || b.ctrlKey || b.shiftKey || b.metaKey || (b.preventDefault && b.preventDefault(), detix$$module$synpdf += a ? 1 : -1, 0 > detix$$module$synpdf && (detix$$module$synpdf = deTijden$$module$synpdf.length - 1), detix$$module$synpdf >= deTijden$$module$synpdf.length && (detix$$module$synpdf = 0), playPause2$$module$synpdf(!1, deTijden$$module$synpdf[detix$$module$synpdf].t + TOFF$$module$synpdf + offset$$module$synpdf))
};
Wijzer$$module$synpdf.prototype.goUpDown = function (a, b, c) {
    if (b && opt$$module$synpdf.advncd) c = 1 * opt$$module$synpdf.pagenum, opt$$module$synpdf.pagenum = a ? c + 1 : c - 1, setPagenum$$module$synpdf(c);
    else {
        if (!deMaten$$module$synpdf.length) return;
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
            c = f.x + f.w / 2;
            for (e = 0; d[e] < f.y;) e += 1;
            if (b) {
                for (b =
                    0; b <= pageStfIx$$module$synpdf.length && e >= pageStfIx$$module$synpdf[b]; ++b);
                a ? b == pageStfIx$$module$synpdf.length && (b = 0) : (b -= 2, 0 > b && (b = pageStfIx$$module$synpdf.length - 1));
                a = d[pageStfIx$$module$synpdf[b]] - 5
            } else a ? (a = d[e + 1] - 5, e == d.length - 1 && (a = d[0] - 5)) : (0 == e && (e = d.length), a = d[e - 1]);
            this.x2time(c, a, !1)
        }
    }
};
Wijzer$$module$synpdf.prototype.showSyncInfo = function () {
    this.sinfo.html("duration&nbsp;measure: " + (detix$$module$synpdf < deTijden$$module$synpdf.length - 1 ? deTijden$$module$synpdf[detix$$module$synpdf + 1].t - deTijden$$module$synpdf[detix$$module$synpdf].t : 0).toFixed(3) + " sec.<br>");
    this.sinfo.append("media&nbsp;offset: " + offset$$module$synpdf.toFixed(3) + " sec.")
};
Wijzer$$module$synpdf.prototype.changeTimesKeyb = function (a) {
    if (!(detix$$module$synpdf >= deTijden$$module$synpdf.length - 1)) {
        var b = deTijden$$module$synpdf[detix$$module$synpdf + 1];
        b.t += a;
        b.t = Math.round(1E3 * b.t) / 1E3
    }
};
Wijzer$$module$synpdf.prototype.changeOffset = function (a) {
    offset$$module$synpdf += a;
    offset$$module$synpdf = Math.round(1E3 * offset$$module$synpdf) / 1E3;
    for (var b = 1; b < deTijden$$module$synpdf.length; ++b) {
        var c = deTijden$$module$synpdf[b];
        c.t -= a;
        c.t = Math.round(1E3 * c.t) / 1E3
    }
};
Wijzer$$module$synpdf.prototype.startSync = function () {
    deTijden$$module$synpdf.splice(lastSynced$$module$synpdf + 1);
    lastSynced$$module$synpdf = deTijden$$module$synpdf.length - 1;
    if (-1 == lastSynced$$module$synpdf) {
        $(".demaat").css({
            width: "0px",
            x: "0px"
        });
        xcurprev$$module$synpdf = -1;
        deTijden$$module$synpdf = [];
        for (var a = 0; a < detix$$module$synpdf; ++a) deTijden$$module$synpdf.push({
            t: 0,
            mix: a
        });
        --detix$$module$synpdf;
        --demix$$module$synpdf;
        offset$$module$synpdf = 0;
        playPause2$$module$synpdf(!1, 0)
    } else a = deTijden$$module$synpdf[lastSynced$$module$synpdf],
        a.mix < deMaten$$module$synpdf.length - 1 && playPause2$$module$synpdf(!1, a.t + TOFF$$module$synpdf + offset$$module$synpdf)
};
Wijzer$$module$synpdf.prototype.setTmargin = function () {
    var c = deMaten$$module$synpdf[demix$$module$synpdf] || deMaten$$module$synpdf[0];
    if (!c) { this.tmargin = 0; return; }
    var a = $("#notation").offset().top,
        b = $("#rollijn").offset().top;
    b < a && (b = a + 15, $("#rollijn").css("top", b + "px"));
    var viewScale = getPdfViewScale$$module$synpdf();
    b > c.y * viewScale + a && (b = a + c.y * viewScale - dottedHeight$$module$synpdf, $("#rollijn").css("top", b + "px"));
    var d = $("#notation").height();
    b + 2 * dottedHeight$$module$synpdf > a + d && (b = a + d - 2 * dottedHeight$$module$synpdf, $("#rollijn").css("top", b + "px"));
    this.tmargin = (dottedHeight$$module$synpdf + b - a) / viewScale;
    doeRol$$module$synpdf(c.y - this.tmargin, 1)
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
    var c = this.width;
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
    for (var b = 1, c = 0; c <= a && b < deMetriek$$module$synpdf.length;) c += deMetriek$$module$synpdf[b].bxs.reduce(function (a, b) {
        return a + b.length - 1
    }, 0), b += 1;
    return b - 1
}

function page2msr$$module$synpdf(a) {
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



function doeRol$$module$synpdf(a, b) {
    if (disableScrollingCheck === 1) return;

    if (0 > a) {
        a = deMaten$$module$synpdf[demix$$module$synpdf] || deMaten$$module$synpdf[0];
        deNot$$module$synpdf.scrollTop = 0;
        $("#rollijn").css("top", a.y * getPdfViewScale$$module$synpdf() + $("#notation").offset().top - dottedHeight$$module$synpdf - 1);
        msc_wz$$module$synpdf && msc_wz$$module$synpdf.setTmargin();
    } else {
        a = Math.round(a * getPdfViewScale$$module$synpdf());
        if (deNot$$module$synpdf.scrollTop != a) {
            if (hasSmooth$$module$synpdf) {
                deNot$$module$synpdf.style["scroll-behavior"] = b ? "auto" : "smooth";
            }
            if (b || hasSmooth$$module$synpdf) {
                deNot$$module$synpdf.scrollTop = a;
            } else {
                $(deNot$$module$synpdf).animate({
                    scrollTop: a
                });
            }
        }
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
        if (Array.isArray(a.csl)) {
            a.csl = a.csl.map(function (y) {
                return 1 * y + c;
            });
        }
        if (Array.isArray(a.csr)) {
            a.csr = a.csr.map(function (y) {
                return 1 * y + c;
            });
        }
    });
    function getSystemEdgeLines(system) {
        var cs = Array.isArray(system.cs) ? system.cs.slice() : [];
        function normalizeEdgeLines(edgeLines) {
            if (!Array.isArray(edgeLines) || edgeLines.length < 2) return null;
            if (cs.length === 2 && edgeLines.length > 2) {
                return [edgeLines[0], edgeLines[edgeLines.length - 1]];
            }
            return edgeLines.slice();
        }
        var csl = normalizeEdgeLines(system.csl);
        var csr = normalizeEdgeLines(system.csr);
        if ((!csl || !csr || csl.length !== csr.length) && cs.length >= 2) {
            csl = cs.slice();
            csr = cs.slice();
        }
        if ((!csl || !csr || csl.length !== csr.length) && cs.length < 2) {
            csl = null;
            csr = null;
        }
        if (cs.length < 2 && csl && csr && csl.length === csr.length) {
            cs = csl.map(function (leftY, index) {
                return (leftY + csr[index]) / 2;
            });
        }
        return {
            cs: cs,
            left: csl || cs.slice(),
            right: csr || cs.slice()
        };
    }
    function interpolateSystemLine(system, lineIndex, x) {
        var xs = system.xs || { x1: 0, x2: 0 };
        var edges = getSystemEdgeLines(system);
        var left = edges.left[lineIndex];
        var right = edges.right[lineIndex];
        if (typeof left !== "number" || typeof right !== "number") return null;
        if (xs.x2 === xs.x1) return left;
        var t = (x - xs.x1) / (xs.x2 - xs.x1);
        t = Math.max(0, Math.min(1, t));
        return left + t * (right - left);
    }
    var e;
    for (e = 0; e < d.length; ++e) {
        var system = d[e];
        var edgeLines = getSystemEdgeLines(system);
        var f = edgeLines.cs;
        var g = f[0];
        var p = f[f.length - 1];
        var m = b[e];
        var paths = system.autoFullScore?.barlineXs && typeof SynpdfFullScoreCnn !== 'undefined'
            ? m.map(function (bar) {
                var path = SynpdfFullScoreCnn.getBarlinePath(system, bar, deMetriek$$module$synpdf[0]);
                if (path && c) path.ys = path.ys.map(function (y) { return y + c; });
                return path;
            }) : null;
        for (f = 0; f < m.length - 1; ++f) {
            // Use absolute values for coordinates (negative = split marker)
            var n = Math.abs(m[f]);
            var l = Math.abs(m[f + 1]);
            var leftPath = paths && paths[f], rightPath = paths && paths[f + 1];
            var topLeft = interpolateSystemLine(system, 0, leftPath ? leftPath.xs[0] : n);
            var topRight = interpolateSystemLine(system, 0, rightPath ? rightPath.xs[0] : l);
            var bottomLeft = interpolateSystemLine(system, system.cs.length - 1, leftPath ? leftPath.xs.at(-1) : n);
            var bottomRight = interpolateSystemLine(system, system.cs.length - 1, rightPath ? rightPath.xs.at(-1) : l);
            if ([topLeft, topRight, bottomLeft, bottomRight].some(function (v) { return typeof v !== "number"; })) {
                topLeft = topRight = g;
                bottomLeft = bottomRight = p;
            }
            var boxTop = Math.min(topLeft, topRight, bottomLeft, bottomRight);
            var boxBottom = Math.max(topLeft, topRight, bottomLeft, bottomRight);
            var box = {
                x: n, y: boxTop, w: l - n, h: boxBottom - boxTop,
                ytl: topLeft, ytr: topRight, ybl: bottomLeft, ybr: bottomRight
            };
            if (leftPath || rightPath) {
                box.leftPath = leftPath;
                box.rightPath = rightPath;
            }

            // A negative left barline continues the preceding measure.
            if (m[f] < 0 && deMaten$$module$synpdf.length > 0) {
                var prevMeasure = deMaten$$module$synpdf[deMaten$$module$synpdf.length - 1];
                if (!prevMeasure.linkedBoxes) prevMeasure.linkedBoxes = [];
                prevMeasure.linkedBoxes.push(box);
                prevMeasure.split = true;
            } else {
                box.split = m[f + 1] < 0;
                deMaten$$module$synpdf.push(box);
            }
        }
    }
    for (e = deTijden$$module$synpdf.length; e < deMaten$$module$synpdf.length; ++e) deTijden$$module$synpdf.push({
        t: 0 < e ? deTijden$$module$synpdf[e - 1].t +
            2 : 0,
        mix: e
    });
    return a
}

function addDummySys$$module$synpdf() {
    // A scan containing only invalid candidates can legitimately be empty.
    // Keep the editor usable so the detection settings can be adjusted again.
    if (!Cs$$module$synpdf.length || !deMaten$$module$synpdf.length) {
        $("#render, #wait").toggle(!1);
        return;
    }
    var a = Cs$$module$synpdf[Cs$$module$synpdf.length - 1],
        b = a.xs.x2;
    Cs$$module$synpdf.push({
        cs: [a.cs[0], a.cs[a.cs.length - 1]],
        csl: Array.isArray(a.csl) ? a.csl.slice() : [a.cs[0], a.cs[a.cs.length - 1]],
        csr: Array.isArray(a.csr) ? a.csr.slice() : [a.cs[0], a.cs[a.cs.length - 1]],
        xs: {
            x1: b,
            x2: b - 4
        }
    });
    $("#render").toggle(!1);
    a = deMaten$$module$synpdf[deMaten$$module$synpdf.length - 1];
    deMaten$$module$synpdf.push({
        x: a.x + a.w,
        y: a.y,
        w: 2,
        h: a.h,
        endMarker: true
    });
    a = deTijden$$module$synpdf.length;
    a < deMaten$$module$synpdf.length && deTijden$$module$synpdf.push({
        t: deTijden$$module$synpdf[a - 1].t + 2,
        mix: a
    });
    // $("#notation").append('<div id="leeg" style="height:' + bottomSpace$$module$synpdf +
    //     'px">&nbsp;</div>');
    msc_wz$$module$synpdf && msc_wz$$module$synpdf.setTmargin()
}

function getNotationRenderWidth$$module$synpdf() {
    if (!deNot$$module$synpdf) return 0;
    const notationStyle = window.getComputedStyle(deNot$$module$synpdf);
    const paddingRight = parseFloat(notationStyle.paddingRight) || 0;
    return Math.max(0, Math.round(deNot$$module$synpdf.clientWidth - paddingRight));
}

function readPdfdoc$$module$synpdf() {
    var renderToken = ++foregroundRenderToken$$module$synpdf;
    opt$$module$synpdf.pagewd = Number(opt$$module$synpdf.fixwd) || 2000;
    updatePdfWidthLabel$$module$synpdf();
    if (typeof updateBarlineThresholdControl === "function") updateBarlineThresholdControl();
    schaalMetriek$$module$synpdf();
    applyPdfViewZoom$$module$synpdf();
    Cs$$module$synpdf = [];
    pageStfIx$$module$synpdf = [];
    deMaten$$module$synpdf = [];
    demix$$module$synpdf = 0;
    msc_wz$$module$synpdf = null;
    skipn$$module$synpdf = parseInt(opt$$module$synpdf.skipn);
    rendering$$module$synpdf = 1;
    $("#render").html("rendering ...").toggle(!0);
    pdfDoc$$module$synpdf.src ? setTimeout(function () {  // tries jpeg first, then reads as pdf
        if (renderToken === foregroundRenderToken$$module$synpdf) goJpeg$$module$synpdf(0);
    },
        100) : goPage$$module$synpdf(1, 0, renderToken)
}

function hasCompleteMetricPages$$module$synpdf() {
    if (!pdfDoc$$module$synpdf || !pdfDoc$$module$synpdf.numPages) return false;
    if (!Array.isArray(deMetriek$$module$synpdf) || deMetriek$$module$synpdf.length <= pdfDoc$$module$synpdf.numPages) {
        return false;
    }
    for (var p = 1; p <= pdfDoc$$module$synpdf.numPages; p++) {
        if (!deMetriek$$module$synpdf[p] || !Array.isArray(deMetriek$$module$synpdf[p].cxs) || !Array.isArray(deMetriek$$module$synpdf[p].bxs)) {
            return false;
        }
    }
    return true;
}

async function renderMetricPage$$module$synpdf(page, canvas, width) {
    // Hidden analysis pages do not need display-frame pacing. Print and display
    // can show different annotations, so retain display rendering when any PDF
    // annotations or XFA content exist.
    var intent = "display";
    if (!page.isPureXfa) {
        try {
            var annotations = await page.getAnnotations({ intent: "any" });
            if (!annotations.length) intent = "print";
        } catch (_error) { /* Keep the normal display path if inspection fails. */ }
    }
    var viewport = page.getViewport({ scale: width / page._pageInfo.view[2] });
    canvas.height = Math.round(viewport.height);
    canvas.width = Math.round(viewport.width);
    await page.render({
        canvasContext: canvas.getContext("2d", { willReadFrequently: true }),
        viewport: viewport,
        intent: intent
    }).promise;
}

async function precomputeAdvancedMetrics$$module$synpdf() {
    if (!opt$$module$synpdf.advncd || !pdfDoc$$module$synpdf || !pdfDoc$$module$synpdf.getPage || metricPrecomputeInProgress$$module$synpdf) {
        return;
    }
    if (hasCompleteMetricPages$$module$synpdf()) {
        return;
    }

    metricPrecomputeInProgress$$module$synpdf = 1;
    var token = ++metricPrecomputeToken$$module$synpdf;
    var sourceDoc = pdfDoc$$module$synpdf;
    var extraLoadingTask = null;
    var failed = false;
    function isCurrent() {
        return token === metricPrecomputeToken$$module$synpdf &&
            sourceDoc === pdfDoc$$module$synpdf && opt$$module$synpdf.advncd;
    }
    function hasPage(pageNum) {
        var entry = deMetriek$$module$synpdf[pageNum];
        return entry && Array.isArray(entry.cxs) && Array.isArray(entry.bxs);
    }
    try {
        var totalPages = sourceDoc.numPages || 0;
        var pendingPages = [];
        for (var p = 1; p <= totalPages; p++) {
            if (!hasPage(p)) pendingPages.push(p);
        }
        var completedPages = totalPages - pendingPages.length;
        var nextIndex = 0;
        function updateProgress() {
            if (!isCurrent()) return;
            $("#wait").html("Computing page metrics: " + completedPages + "/" + totalPages).css({
                display: "block",
                background: "rgb(220,235,255)"
            });
        }
        updateProgress();

        async function scanPages(renderDoc) {
            var canvas = document.createElement("canvas");
            try {
                while (isCurrent() && !failed && nextIndex < pendingPages.length) {
                    var pageNum = pendingPages[nextIndex++];
                    if (!hasPage(pageNum)) {
                        var page = await renderDoc.getPage(pageNum);
                        try {
                            if (!isCurrent() || failed) break;
                            var width = deMetriek$$module$synpdf[0];
                            await renderMetricPage$$module$synpdf(page, canvas, width);
                            if (!isCurrent() || failed) break;
                            // A resize invalidates this render's coordinates. Leave the
                            // page pending for the current document's next pass.
                            if (width !== deMetriek$$module$synpdf[0]) continue;
                            // Navigation may have computed this page while rendering.
                            if (!hasPage(pageNum)) {
                                var metricPage = scanPageMetrics$$module$synpdf(canvas, parseInt(opt$$module$synpdf.seln));
                                deMetriek$$module$synpdf[pageNum] = metricPage.cxs.length ? metricPage : { cxs: [], bxs: [] };
                            }
                        } finally {
                            if (page && typeof page.cleanup === "function") {
                                try { page.cleanup(); } catch (_cleanupErr) { /* ignore */ }
                            }
                        }
                    }
                    completedPages++;
                    updateProgress();
                    // Yield to input/painting without a fixed 20 ms per-page wait.
                    await new Promise(function (resolve) { setTimeout(resolve, 0); });
                }
            } catch (error) {
                failed = true;
                throw error;
            } finally {
                canvas.width = canvas.height = 0;
            }
        }

        async function startExtraRenderer() {
            // Decode at most two pages in parallel. A second task on the same
            // PDF.js document still shares its single decoding worker.
            if (pendingPages.length < 8 || !sourceDoc.getData || !sourceDoc.getPermissions) return null;
            try {
                // Reopening encrypted bytes would require another password prompt.
                if (await sourceDoc.getPermissions() !== null || !isCurrent()) return null;
                var data = await sourceDoc.getData();
                if (!isCurrent()) return null;
                extraLoadingTask = pdfjsLib.getDocument({ data: data.slice() });
                extraLoadingTask.onPassword = function () { extraLoadingTask.destroy(); };
                return await extraLoadingTask.promise;
            } catch (_error) {
                // Parallel decoding is optional; the original document keeps working.
                return null;
            }
        }
        var extraRenderer = startExtraRenderer();
        var jobs = [scanPages(sourceDoc), extraRenderer.then(function (doc) {
            return doc && isCurrent() && !failed ? scanPages(doc) : undefined;
        })];
        var outcomes = await Promise.allSettled(jobs);
        for (var j = 0; j < outcomes.length; j++) {
            if (outcomes[j].status === "rejected") throw outcomes[j].reason;
        }
        if (isCurrent() && hasCompleteMetricPages$$module$synpdf()) {
            MetricStore.setMetricData(deMetriek$$module$synpdf, { clone: false });
        }
    } catch (err) {
        if (isCurrent()) console.error("Advanced metric precompute failed:", err);
    } finally {
        if (extraLoadingTask && !extraLoadingTask.destroyed) {
            try { await extraLoadingTask.destroy(); } catch (_error) { /* Already stopping. */ }
        }
        if (token === metricPrecomputeToken$$module$synpdf) {
            metricPrecomputeInProgress$$module$synpdf = 0;
            $("#wait").css("display", "none");
            if (isCurrent() && !failed && !hasCompleteMetricPages$$module$synpdf()) {
                setTimeout(precomputeAdvancedMetrics$$module$synpdf, 0);
            }
        }
    }
}

async function resolvePdfAutoWidth$$module$synpdf(doc, maxWidth) {
    var cap = Number.isFinite(Number(maxWidth)) ? Math.round(Number(maxWidth)) : 4000;
    if (!doc) return Math.min(cap, 2000);
    if (doc.src) {
        var imgW = Number(doc.naturalWidth || doc.width);
        return Number.isFinite(imgW) && imgW >= 500 ? Math.min(cap, Math.round(imgW)) : Math.min(cap, 2000);
    }
    if (typeof doc.getPage !== "function") return Math.min(cap, 2000);
    try {
        var pageCount = Math.min(5, Math.max(1, Number(doc.numPages) || 1));
        var ops = typeof pdfjsLib !== "undefined" && pdfjsLib && pdfjsLib.OPS ? pdfjsLib.OPS : {};
        var maxRaster = 0;
        for (var p = 1; p <= pageCount; p++) {
            var page = await doc.getPage(p);
            if (!page || typeof page.getOperatorList !== "function") continue;
            try {
                var opList = await page.getOperatorList();
                if (!opList || !Array.isArray(opList.fnArray) || !Array.isArray(opList.argsArray)) continue;
                var rotate = (((Number(page.rotate) || 0) % 360) + 360) % 360;
                var swapped = rotate === 90 || rotate === 270;
                for (var i = 0; i < opList.fnArray.length; i++) {
                    var fn = opList.fnArray[i];
                    var args = opList.argsArray[i];
                    if (!args) continue;
                    var w = 0, h = 0;
                    if (fn === ops.paintImageXObject || fn === ops.paintJpegXObject) {
                        w = Number(args[1]);
                        h = Number(args[2]);
                    } else if (fn === ops.paintInlineImageXObject || fn === ops.paintImageMaskXObject) {
                        if (args[0] && typeof args[0] === "object") {
                            w = Number(args[0].width);
                            h = Number(args[0].height);
                        }
                    }
                    var nativeW = swapped ? h : w;
                    if (Number.isFinite(nativeW) && nativeW > maxRaster) {
                        maxRaster = nativeW;
                    }
                }
                if (maxRaster >= cap) break;
            } finally {
                if (typeof page.cleanup === "function") {
                    try { page.cleanup(); } catch (_cleanupErr) { /* ignore */ }
                }
            }
        }
        if (maxRaster >= 500) return Math.min(cap, Math.round(maxRaster));
        return cap;
    } catch (_err) {
        return Math.min(cap, 2000);
    }
}

function readPdf$$module$synpdf(a, b) {
    initGlobals$$module$synpdf();
    opt$$module$synpdf.pagenum = 1;
    $("#pagenum").val(1);
    if (typeof window !== "undefined" && window.SynpdfAutoBarlines) window.SynpdfAutoBarlines.opened();

    var c = a,
        d;

    if (b === "url") {
        d = /jpe?g$/i.test(c);
    }

    if (b === "pdfbin") {
        a = new Uint8Array(a);
    }

    if (b === "jpgbin") {
        if (typeof activeJpegBlobUrl$$module$synpdf === "string" && activeJpegBlobUrl$$module$synpdf) {
            try { URL.revokeObjectURL(activeJpegBlobUrl$$module$synpdf); } catch (_err) { /* ignore */ }
        }
        jpgData = new Uint8Array(a);
        b = "url";
        c = new Blob([a], { type: "image/jpeg" });
        c = URL.createObjectURL(c);
        activeJpegBlobUrl$$module$synpdf = c;
    }

    var loadToken = typeof foregroundRenderToken$$module$synpdf === "number" ? foregroundRenderToken$$module$synpdf : 0;
    var loadingTask = null;
    function disposeStaleDoc(doc) {
        if (typeof disposePdfDocument$$module$synpdf === "function") {
            disposePdfDocument$$module$synpdf(doc, loadingTask);
            return;
        }
        try {
            if (loadingTask && !loadingTask.destroyed && typeof loadingTask.destroy === "function") {
                Promise.resolve(loadingTask.destroy()).catch(function () {});
            } else if (doc && typeof doc.destroy === "function") {
                Promise.resolve(doc.destroy()).catch(function () {});
            }
        } catch (_err) { /* ignore */ }
    }
    function finishOpen(doc) {
        if (typeof foregroundRenderToken$$module$synpdf === "number" && foregroundRenderToken$$module$synpdf !== loadToken) {
            disposeStaleDoc(doc);
            return;
        }
        pdfDoc$$module$synpdf = doc;
        if (doc && doc.numPages) $("#pagenum").attr("max", doc.numPages);
        readPdfdoc$$module$synpdf();
    }

    function applyAutoWidthAndRead(doc) {
        if (typeof foregroundRenderToken$$module$synpdf === "number" && foregroundRenderToken$$module$synpdf !== loadToken) {
            disposeStaleDoc(doc);
            return;
        }
        var hasSavedMetrics = typeof deMetriek$$module$synpdf !== "undefined" &&
            Array.isArray(deMetriek$$module$synpdf) &&
            deMetriek$$module$synpdf.length > 1 &&
            Number(deMetriek$$module$synpdf[0]) >= 500;
        if (opt$$module$synpdf.manualPageWidth || hasSavedMetrics || typeof resolvePdfAutoWidth$$module$synpdf !== "function") {
            finishOpen(doc);
            return;
        }
        if (doc && doc.src) {
            var imgW = Number(doc.naturalWidth || doc.width);
            if (Number.isFinite(imgW) && imgW >= 500) {
                opt$$module$synpdf.fixwd = Math.min(4000, Math.round(imgW));
                $("#fixwd").val(opt$$module$synpdf.fixwd);
            }
            finishOpen(doc);
            return;
        }
        if (!doc || typeof doc.getPage !== "function") {
            finishOpen(doc);
            return;
        }
        if (typeof rendering$$module$synpdf !== "undefined") rendering$$module$synpdf = 1;
        resolvePdfAutoWidth$$module$synpdf(doc, 4000).then(function (autoWidth) {
            if (typeof foregroundRenderToken$$module$synpdf === "number" && foregroundRenderToken$$module$synpdf !== loadToken) {
                disposeStaleDoc(doc);
                return;
            }
            if (!opt$$module$synpdf.manualPageWidth && Number.isFinite(autoWidth) && autoWidth >= 500) {
                opt$$module$synpdf.fixwd = Math.min(4000, Math.round(autoWidth));
                $("#fixwd").val(opt$$module$synpdf.fixwd);
            }
            finishOpen(doc);
        }, function () {
            finishOpen(doc);
        });
    }

    if (b === "url" && (d || /^blob:/.test(c))) {
        var imgDoc = new Image();
        imgDoc.crossOrigin = "anonymous";
        imgDoc.src = c;
        imgDoc.onload = function () {
            applyAutoWidthAndRead(imgDoc);
        };
    } else {
        loadingTask = pdfjsLib.getDocument(a);
        if (typeof pdfLoadingTask$$module$synpdf !== "undefined") {
            pdfLoadingTask$$module$synpdf = loadingTask;
        }
        loadingTask.promise.then(function (loadedDoc) {
            applyAutoWidthAndRead(loadedDoc);
        }, function (err) {
            if (typeof foregroundRenderToken$$module$synpdf === "number" && foregroundRenderToken$$module$synpdf !== loadToken) return;
            console.error("Failed to load PDF document:", err);
        });
    }
}

async function goPage$$module$synpdf(pageNumber, pageOffset, renderToken) {
    var sourceDoc = pdfDoc$$module$synpdf;
    if (renderToken === undefined) renderToken = foregroundRenderToken$$module$synpdf;
    if (opt$$module$synpdf.advncd) pageNumber = Number(opt$$module$synpdf.pagenum);
    var handoff = false, succeeded = false, page = null, canvas = null, attachedCanvas = false;
    function isCurrent() {
        return sourceDoc === pdfDoc$$module$synpdf && renderToken === foregroundRenderToken$$module$synpdf;
    }
    try {
        page = await sourceDoc.getPage(pageNumber);
        if (!isCurrent()) return;
        $("#render").html("rendering page: " + pageNumber + "/" + sourceDoc.numPages);
        canvas = document.createElement("canvas");
        // Batch detection navigates through this same renderer. Reuse the
        // annotation-aware analysis path so plain score pages render in hidden tabs.
        await renderMetricPage$$module$synpdf(page, canvas, deMetriek$$module$synpdf[0]);
        if (!isCurrent()) return;
        // D may select another page while the preceding page is still rendering.
        if (opt$$module$synpdf.advncd && Number(opt$$module$synpdf.pagenum) !== pageNumber) {
            doresize$$module$synpdf = 1;
            return;
        }
        var queuedResize = doresize$$module$synpdf;
        // A second review edit can request a redraw while PDF.js is rendering.
        // compPage consumes the reuse flag, but the queued redraw needs it too.
        var queuedReuse = queuedResize && pageNumChanged$$module$synpdf;
        canvas = compPage$$module$synpdf(canvas, pageNumber, pageOffset);
        if (queuedReuse) pageNumChanged$$module$synpdf = 1;
        attachedCanvas = true;
        // startIntf clears this flag; retain an O/resize requested during rendering.
        doresize$$module$synpdf = doresize$$module$synpdf || queuedResize;
        if (opt$$module$synpdf.advncd || (!doresize$$module$synpdf && pageNumber === sourceDoc.numPages)) {
            addDummySys$$module$synpdf();
            succeeded = true;
        } else if (!doresize$$module$synpdf) {
            handoff = true;
            goPage$$module$synpdf(pageNumber + 1, pageOffset + canvas.height, renderToken);
        }
    } catch (error) {
        if (isCurrent()) {
            console.error("Could not render page " + pageNumber + ":", error);
            var message = "Could not render page " + pageNumber + ". Press O to retry or D to move to the next page.";
            $("#err").text(message);
            $("#wait").text(message).css("display", "block");
        }
    } finally {
        if (page && typeof page.cleanup === "function") {
            try { page.cleanup(); } catch (_cleanupErr) { /* ignore */ }
        }
        if (canvas && !attachedCanvas) {
            canvas.width = 0;
            canvas.height = 0;
        }
        // Failed scans/composition must release the same lock as successful pages.
        // An old document's completion must never unlock its replacement's render.
        if (isCurrent() && !handoff) {
            rendering$$module$synpdf = 0;
            $("#render").toggle(false);
            if (doresize$$module$synpdf) {
                doresize$$module$synpdf = 0;
                resizePdf$$module$synpdf();
            } else if (succeeded && opt$$module$synpdf.advncd &&
                !(typeof window !== "undefined" && window.SynpdfAutoBarlines && window.SynpdfAutoBarlines.running &&
                    window.SynpdfBarlineDetection && window.SynpdfBarlineDetection.supportsDirectPdfRender)) {
                setTimeout(precomputeAdvancedMetrics$$module$synpdf, 0);
            }
        }
    }
}
//Check for disable scrolling at end of compPage. Otherwise this messes up the doeRol scrolling line.
let disableScrollingCheck = 0;
function disableScrolling() {
    window.scrollTo(0, initialScrollTop);
}
function compPage$$module$synpdf(a, b, c) {
    var d = deMetriek$$module$synpdf[b];
    if (!d || opt$$module$synpdf.advncd && !pageNumChanged$$module$synpdf) {
        var savedPartJumps = d && d.partJumps;
        var cnnTraining = d && d.cnnTraining;
        d = scanPageMetrics$$module$synpdf(a, parseInt(opt$$module$synpdf.seln));
        if (savedPartJumps) d.partJumps = savedPartJumps;
        if (cnnTraining) d.cnnTraining = cnnTraining;
        deMetriek$$module$synpdf[b] = d
    }
    pageNumChanged$$module$synpdf = 0;
    a = knip$$module$synpdf(a, d, c);
    pageStfIx$$module$synpdf.push(Cs$$module$synpdf.length);
    Cs$$module$synpdf = Cs$$module$synpdf.concat(d.cxs);
    msc_wz$$module$synpdf || startIntf$$module$synpdf(a);
    $("#notation").append(a);
    applyPdfViewZoom$$module$synpdf();
    $(a).on("mousedown touchstart", kliklang$$module$synpdf);
    deMaten$$module$synpdf.length >= demix$$module$synpdf && msc_wz$$module$synpdf.cursorTime && msc_wz$$module$synpdf.time2x(msc_wz$$module$synpdf.cursorTime);
    maatStrepen$$module$synpdf();
    drawStaffLines$$module$synpdf();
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
    if (elmed$$module$synpdf && msc_wz$$module$synpdf && (!yubchk$$module$synpdf || elmed$$module$synpdf == ybplayer$$module$synpdf)) {
        var b = (yubchk$$module$synpdf ? elmed$$module$synpdf.getCurrentTime() : elmed$$module$synpdf.currentTime) - offset$$module$synpdf;
        var c = b;
        opt$$module$synpdf.loop && (b > lpRec$$module$synpdf.loopEnd && (b = lpRec$$module$synpdf.loopStart), b < lpRec$$module$synpdf.loopStart && (b =
            lpRec$$module$synpdf.loopStart + TOFF$$module$synpdf), b != c && (yubchk$$module$synpdf ? elmed$$module$synpdf.seekTo(b + offset$$module$synpdf, !0) : elmed$$module$synpdf.currentTime = b + offset$$module$synpdf));
        !msc_wz$$module$synpdf || a && 0 != a % 10 || msc_wz$$module$synpdf.time2x(b)
    }
}

// This helper converts a pointer event into coordinates relative to the #notation content,
// correctly handling both window scrolling and #notation internal scrolling.
function getNotationRelativeCoords(evt) {
    const touch = (typeof touchDev$$module$synpdf === 'undefined'
        ? (evt.type && evt.type.startsWith('touch'))
        : touchDev$$module$synpdf)
        ? (evt.originalEvent ? evt.originalEvent.changedTouches[0] : evt.changedTouches[0])
        : evt;

    const clientX = touch.clientX;
    const clientY = touch.clientY;
    const notation = document.getElementById('notation');
    const rect = notation.getBoundingClientRect();
    const viewScale = getPdfViewScale$$module$synpdf();
    const xInNotation = (clientX - rect.left + notation.scrollLeft) / viewScale;
    const yInNotation = (clientY - rect.top + notation.scrollTop) / viewScale;

    return { xInNotation, yInNotation, clientX, clientY };
}

function kliklang$$module$synpdf(evt) {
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

                if (500 < (new Date).getTime() - touch_tb$$module$synpdf &&
                    window.SynpdfPartJumpEditor && window.SynpdfPartJumpEditor.handleLongClick(coords)) return;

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

    // Document-based offsets at start
    var $notation = $("#notation");
    var notationOffset = $notation.offset();
    var notationScrollTop = $notation.scrollTop() || 0;

    var elStart = $el.offset(); // document-based
    var grabDX = start.clientX + (window.pageXOffset || 0) - elStart.left;
    var grabDY = start.clientY + (window.pageYOffset || 0) - elStart.top;

    var startClientY = start.clientY, startClientX = start.clientX;
    var isShift = start.shiftKey;
    touch_moved$$module$synpdf = 0;
    touch_tb$$module$synpdf = (new Date).getTime();

    $scope.on(touchDev$$module$synpdf ? "touchmove" : "mousemove", function (moveEvt) {
        moveEvt.stopPropagation();
        moveEvt.preventDefault();
        var m = touchDev$$module$synpdf ? moveEvt.originalEvent.changedTouches[0] : moveEvt;
        if (touch_moved$$module$synpdf = 10 < Math.abs(m.clientY - startClientY) + Math.abs(m.clientX - startClientX)) {
            var mDocX = m.clientX + (window.pageXOffset || 0);
            var mDocY = m.clientY + (window.pageYOffset || 0);

            var newLeftDoc = mDocX - grabDX; // document-based left of element
            var newTopDoc = mDocY - grabDY; // document-based top of element

            // Convert to notation content coordinates for saving
            var viewScale = getPdfViewScale$$module$synpdf();
            var xInNotation = (newLeftDoc - (notationOffset ? notationOffset.left : 0) + ($notation.scrollLeft() || 0)) / viewScale;
            var yInNotation = (newTopDoc - (notationOffset ? notationOffset.top : 0) + notationScrollTop) / viewScale;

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
    opt$$module$synpdf.offrol && $("#rollijn").css("top", opt$$module$synpdf.offrol);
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

function drawRes$$module$synpdf(colorIntensityArr, imgWidth, imgHeight, pixelData, analysis) {
    var originalWidth = imgWidth; // Preserve image width
    // Remap descriptive names to original minified internal variables to minimize code churn
    var a = colorIntensityArr;
    var b = imgWidth;
    var c = imgHeight;
    var d_unused = pixelData; // Keep reference
    // Candidate bundles repeatedly score the same rows. Pixels are immutable
    // during a scan, so calculate each row's blackness only once per page.
    var rowScores = analysis ? analysis.rowScores : [];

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
    // Some narrow scan bands contain no usable horizontal peaks. Treat that
    // pass as an empty result so the other bands can still supply geometry.
    if (!a.length) return [];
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

    // Helper function to score how well staff lines align with actual black pixels
    function scoreStaffLines(lines, imageWidth, pixelData) {
        if (!pixelData || !(imageWidth > 0)) return -1;

        var totalBlackness = 0;
        var stride = 4 * imageWidth; // Bytes per row (RGBA)
        // Sample evenly across the interior of the page rather than only x = 0..199,
        // which falls inside the blank left margin on 2000-4000px renders.
        var xStart = imageWidth > 250 ? Math.floor(imageWidth * 0.12) : 0;
        var xEnd = imageWidth > 250 ? Math.ceil(imageWidth * 0.88) : imageWidth;
        var span = Math.max(1, xEnd - xStart);
        var sampleStep = Math.max(1, Math.floor(span / 200));

        for (var i = 0; i < lines.length; i++) {
            var y = Math.round(lines[i]);
            var rowOffset = y * stride;

            if (rowOffset < 0 || rowOffset >= pixelData.length - stride) {
                continue;
            }

            if (rowScores[y] !== undefined) {
                totalBlackness += rowScores[y];
                continue;
            }

            var lineBlackness = 0;
            var inkSamples = 0;
            var samples = 0;
            // Sample pixels horizontally across the interior of the line
            for (var x = xStart; x < xEnd; x += sampleStep) {
                // ROBUST SAMPLING: Check current pixel, pixel above, and pixel below
                // This handles slightly tilted or curved lines by following the darkest path
                var bestPixelBlackness = 0;

                for (var dy = -1; dy <= 1; dy++) {
                    var sampleY = y + dy;
                    var sampleOffset = sampleY * stride;

                    if (sampleOffset >= 0 && sampleOffset < pixelData.length - stride) {
                        var pIdx = sampleOffset + (x * 4);
                        var r = pixelData[pIdx];
                        var g = pixelData[pIdx + 1];
                        var b = pixelData[pIdx + 2];
                        var brightness = (r + g + b) / 3;
                        var blk = (255 - brightness);
                        if (blk > bestPixelBlackness) bestPixelBlackness = blk;
                    }
                }

                lineBlackness += bestPixelBlackness;
                if (bestPixelBlackness > 39) inkSamples++; // brightness < 216
                samples++;
            }
            // Coverage of printed ink distinguishes full-width faint staff lines from
            // dark partial ledger strokes, with darkness as a gentle tie-breaker.
            rowScores[y] = samples > 0
                ? ((inkSamples / samples) * 220 + (lineBlackness / samples) * 0.15)
                : 0;
            totalBlackness += rowScores[y];
        }

        // Return average blackness per line (0-255)
        return lines.length > 0 ? totalBlackness / lines.length : 0;
    }


    // Robust 5-line staff reconstruction (always run this to improve quality)
    if (b.length > 0) {
        var enforcedStaffs = [];
        for (var i = 0; i < b.length; i++) {
            var staffLines = b[i].slice(); // Copy array

            if (staffLines.length >= 2 && staffLines.length < 5) {
                // Calculate spacing between detected lines
                var spacings = [];
                for (var j = 0; j < staffLines.length - 1; j++) {
                    spacings.push(staffLines[j + 1] - staffLines[j]);
                }

                // Find the most common spacing (the "spatium")
                var avgSpacing = spacings.reduce(function (a, b) { return a + b; }, 0) / spacings.length;
                var spatium = Math.round(avgSpacing);

                // Reconstruct 5 lines based on detected pattern
                var reconstructed = [];

                if (staffLines.length === 4) {
                    // Check if 4 lines are equally spaced
                    var isEqualSpaced = spacings.every(function (s) {
                        return Math.abs(s - spatium) < spatium * 0.2;
                    });

                    if (isEqualSpaced) {
                        // 4 equal lines - add 5th at top or bottom
                        // 4 equal lines - probe top and bottom
                        // Helper to find best y in range
                        function findBestY(startY, range) {
                            var bestY = startY;
                            var maxScore = -1;
                            for (var oy = -range; oy <= range; oy++) {
                                var ty = startY + oy;
                                var s = scoreStaffLines([ty], originalWidth, pixelData);
                                if (s > maxScore) {
                                    maxScore = s;
                                    bestY = ty;
                                }
                            }
                            return { y: bestY, score: maxScore };
                        }

                        var predTopY = staffLines[0] - spatium;
                        var predBottomY = staffLines[3] + spatium;

                        var bestTop = findBestY(predTopY, 3);
                        var bestBottom = findBestY(predBottomY, 3);

                        var candidateTop = [bestTop.y].concat(staffLines);
                        var candidateBottom = staffLines.concat([bestBottom.y]);

                        // Compare the single line scores directly!
                        // This avoids diluting the decision with the 4 existing lines.
                        if (bestTop.score > bestBottom.score) {
                            reconstructed = candidateTop;
                        } else {
                            reconstructed = candidateBottom;
                        }
                    } else {
                        // 4 lines with unequal spacing - find the gap
                        var gapIndex = -1;
                        var maxSpacing = 0;
                        for (var k = 0; k < spacings.length; k++) {
                            if (spacings[k] > maxSpacing) {
                                maxSpacing = spacings[k];
                                gapIndex = k;
                            }
                        }

                        // Check if gap is approximately 2x spatium (missing line in middle)
                        if (maxSpacing > spatium * 1.5 && maxSpacing < spatium * 2.5) {
                            // Insert missing line in the gap
                            reconstructed = staffLines.slice(0, gapIndex + 1);
                            reconstructed.push(staffLines[gapIndex] + spatium);
                            reconstructed = reconstructed.concat(staffLines.slice(gapIndex + 1));
                        } else {
                            // Fallback: use first detected line and build down
                            reconstructed = [staffLines[0]];
                            for (var m = 1; m < 5; m++) {
                                reconstructed.push(staffLines[0] + m * spatium);
                            }
                        }
                    }
                } else if (staffLines.length === 3) {
                    // 3 lines detected - check spacing pattern
                    if (spacings[0] < spacings[1] * 1.5) {
                        // Lines 1,2 close together - build down from line 1
                        reconstructed = [staffLines[0]];
                        for (var n = 1; n < 5; n++) {
                            reconstructed.push(staffLines[0] + n * spatium);
                        }
                    } else if (spacings[1] < spacings[0] * 1.5) {
                        // Lines 2,3 close together - build up from line 3
                        reconstructed = [];
                        for (var p = 4; p >= 0; p--) {
                            reconstructed.unshift(staffLines[2] - (4 - p) * spatium);
                        }
                    } else {
                        // Roughly equal - use middle line and build both ways
                        var middleLine = staffLines[1];
                        reconstructed = [
                            middleLine - 2 * spatium,
                            middleLine - spatium,
                            middleLine,
                            middleLine + spatium,
                            middleLine + 2 * spatium
                        ];
                    }
                } else if (staffLines.length === 2) {
                    // 2 lines detected - use first and build down
                    reconstructed = [staffLines[0]];
                    for (var q = 1; q < 5; q++) {
                        reconstructed.push(staffLines[0] + q * spatium);
                    }
                } else {
                    // 1 line or fallback
                    reconstructed = [staffLines[0]];
                    var defaultSpatium = spatium$$module$synpdf || 10;
                    for (var r = 1; r < 5; r++) {
                        reconstructed.push(staffLines[0] + r * defaultSpatium);
                    }
                }

                enforcedStaffs.push(reconstructed);
            } else {
                // Already have 5+ lines or less than 2 - keep original
                enforcedStaffs.push(staffLines);
            }
        }
        b = enforcedStaffs;
    }

    // Validate and optimize 5-line positions by checking pixel blackness
    if (b.length > 0 && c) {
        // c is the pixel data array passed to drawRes
        var optimizedStaffs = [];

        // --- PASS 1: Local Optimization ---
        for (var idx = 0; idx < b.length; idx++) {
            var staffLines = b[idx];

            // Only optimize if we have 5 lines (enforced above)
            if (staffLines.length === 5) {
                // Score the current configuration
                var bestConfig = staffLines.slice();
                var bestScore = scoreStaffLines(staffLines, originalWidth, pixelData);

                // Try small adjustments to find better alignment
                var spatium = staffLines[1] - staffLines[0];

                // Try shifting entire staff up/down by 1-2 pixels
                for (var offset = -2; offset <= 2; offset++) {
                    if (offset === 0) continue;
                    var shiftedLines = staffLines.map(function (y) { return y + offset; });
                    var score = scoreStaffLines(shiftedLines, originalWidth, pixelData);

                    if (score > bestScore) {
                        bestScore = score;
                        bestConfig = shiftedLines;
                    }
                }

                // Try adjusting spacing by ±15% (wider range) and allow sub-pixel precision
                var startY = bestConfig[0];

                for (var spacingAdj = -0.15; spacingAdj <= 0.15; spacingAdj += 0.025) {
                    if (Math.abs(spacingAdj) < 0.01) continue;
                    var adjustedSpatium = spatium * (1 + spacingAdj);
                    var adjustedLines = [startY];
                    for (var k = 1; k < 5; k++) {
                        adjustedLines.push(startY + k * adjustedSpatium);
                    }
                    var score = scoreStaffLines(adjustedLines, originalWidth, pixelData);

                    if (score > bestScore) {
                        bestScore = score;
                        bestConfig = adjustedLines;
                    }
                }

                optimizedStaffs.push(bestConfig);
            } else {
                // Should be covered by previous block, but fallback
                optimizedStaffs.push(staffLines);
            }
        }

        // --- PASS 2: Global Consistency Check ---
        // Calculate median score and spatium to identify outliers
        // (Logs removed for production)

        var scores = [];
        var spatiums = [];

        // Collect stats
        for (var i = 0; i < optimizedStaffs.length; i++) {
            var sLines = optimizedStaffs[i];
            var score = scoreStaffLines(sLines, originalWidth, pixelData);
            var spatium = (sLines[4] - sLines[0]) / 4;
            scores.push(score);
            spatiums.push(spatium);
        }

        // Calculate median score and median spatium
        var sortedScores = scores.slice().sort(function (a, b) { return a - b });
        var medianScore = sortedScores[Math.floor(sortedScores.length / 2)];

        var sortedSpatiums = spatiums.slice().sort(function (a, b) { return a - b });
        var medianSpatium = sortedSpatiums[Math.floor(sortedSpatiums.length / 2)];

        // Identify and recover "bad" staves
        for (var i = 0; i < optimizedStaffs.length; i++) {
            var staffLines = optimizedStaffs[i];
            var score = scores[i];
            var spatium = spatiums[i];

            // Stricter Thresholds:
            // Score < 80% of median (was 70%)
            // Spatium deviates > 10% from median (was 20%)
            var isBadScore = score < medianScore * 0.8;
            var isBadSpatium = Math.abs(spatium - medianSpatium) > medianSpatium * 0.1;

            if (isBadScore || isBadSpatium) {
                // Recovery: Try to find best fit using MEDIAN SPATIUM in a wider search range
                var currentLines = optimizedStaffs[i];
                var centerY = (currentLines[0] + currentLines[4]) / 2;
                var searchRange = medianSpatium * 4; // Check +/- 4 spaces up/down

                var bestRecoveredConfig = currentLines;
                var bestRecoveredScore = score; // Start with current score

                // Scan vertically
                for (var yOffset = -searchRange; yOffset <= searchRange; yOffset++) {
                    // Construct a candidate staff centred at centerY + yOffset
                    var candidateStart = (centerY + yOffset) - (2 * medianSpatium);
                    var candidateLines = [];
                    for (var k = 0; k < 5; k++) {
                        candidateLines.push(candidateStart + k * medianSpatium);
                    }

                    var rScore = scoreStaffLines(candidateLines, originalWidth, pixelData);
                    if (rScore > bestRecoveredScore) {
                        bestRecoveredScore = rScore;
                        bestRecoveredConfig = candidateLines;
                    }
                }

                if (bestRecoveredScore > score * 1.05) { // Only apply if significantly better
                    optimizedStaffs[i] = bestRecoveredConfig;
                }
            }
        }

        b = optimizedStaffs;
    }

    b.map(function (a) {
        return a.reduce(function (a, b) {
            return a + b
        }) / a.length
    });
    return b
}

// Loading, option changes, and CNN preparation use the same staff discovery.
// Normal loading keeps systems grouped; single-staff discovery is explicitly enabled.
function scanPageMetrics$$module$synpdf(image, sliceIndex, scanOptions) {
    var analysis = scanOptions?.analysis || createPageAnalysis$$module$synpdf(image);
    if (scanOptions?.skipBarlines) analysis = Object.assign({}, analysis, { skipBarlines: true });
    var page = opt$$module$synpdf.onestf
        ? countPixMultiBands$$module$synpdf(image, sliceIndex, { analysis: analysis })
        : scanGroupedPageMetrics$$module$synpdf(image, sliceIndex, analysis);
    if (page.cxs?.length && typeof refitDetectedStaves === 'function' && typeof BarlineDetectV2 !== 'undefined') {
        refitDetectedStaves(page, { pixelData: analysis.pixelData, stride: image.width * 4, width: image.width });
    }
    return page;
}

function scanGroupedPageMetrics$$module$synpdf(image, sliceIndex, analysis) {
    var initialSkip = skipn$$module$synpdf;
    var primary = countPix$$module$synpdf(image, sliceIndex, analysis);
    if (primary.cxs.length || opt$$module$synpdf.staffScanBand) return primary;
    // A movement's final system can occupy only the left quarter of the page.
    // Keep the selected scan when it works; try the opposite quarter if empty.
    var previousEerst = opt$$module$synpdf.eerst;
    try {
        opt$$module$synpdf.eerst = previousEerst ? 0 : 1;
        skipn$$module$synpdf = initialSkip;
        return countPix$$module$synpdf(image, sliceIndex, analysis);
    } finally {
        opt$$module$synpdf.eerst = previousEerst;
    }
}

function createPageAnalysis$$module$synpdf(image) {
    var pixels = image && image.pixelData
        ? image.pixelData
        : image.getContext("2d").getImageData(0, 0, image.width, image.height).data;
    var width = image.width;
    var height = image.height || (image.stride ? Math.floor(pixels.length / image.stride) : Math.floor(pixels.length / (width * 4)));
    var totalPixels = width * height;
    var rgbSums = new Uint16Array(totalPixels);
    var gray = new Uint8Array(totalPixels);
    var numSlices = 16;
    var sliceBounds = new Int32Array(numSlices + 1);
    for (var sb = 0; sb <= numSlices; sb++) {
        sliceBounds[sb] = Math.floor((sb * width) / numSlices);
    }
    var sliceSums = new Uint32Array(height * numSlices);
    for (var row = 0; row < height; row++) {
        var rowPixBase = row * width;
        var rowSliceBase = row * numSlices;
        for (var s = 0; s < numSlices; s++) {
            var xStart = sliceBounds[s];
            var xEnd = sliceBounds[s + 1];
            var sSum = 0;
            var pix = rowPixBase + xStart;
            var off = pix * 4;
            for (var x = xStart; x < xEnd; x++, pix++, off += 4) {
                var r = pixels[off];
                var g = pixels[off + 1];
                var b = pixels[off + 2];
                var rgb = r + g + b;
                rgbSums[pix] = rgb;
                gray[pix] = (77 * r + 150 * g + 29 * b + 128) >> 8;
                sSum += rgb;
            }
            sliceSums[rowSliceBase + s] = sSum;
        }
    }
    return {
        pixelData: pixels,
        rgbSums: rgbSums,
        gray: gray,
        sliceBounds: sliceBounds,
        sliceSums: sliceSums,
        rowScores: [],
        vsysCache: Object.create(null),
        vsysGapCache: Object.create(null)
    };
}

function countPix$$module$synpdf(image, sliceIndex, analysis) {
    var pixelIndex, avgRowColor;  // Define the local variables
    var imageWidth = image.width;  // Get the width of the image
    var g = 4 * imageWidth;  // Multiply width by 4 for later calculations
    var imageHeight = image.height || (image.stride ? Math.floor(image.pixelData.length / image.stride) : 0);  // Get the height of the image
    analysis = analysis || createPageAnalysis$$module$synpdf(image);
    var imagePixelData = analysis.pixelData;
    var currentPixelOffset = 0;  // Initialize variables for the upcoming loop
    var colorIntensityArray = [];
    var loopStartOffset = 4 * Math.floor(0.75 * imageWidth), loopEndOffset = g;
    opt$$module$synpdf.eerst && (loopStartOffset = 0, loopEndOffset = 4 * Math.floor(0.25 * imageWidth));
    // Multi-band discovery chooses a band for each pass; an explicit grouped
    // scan uses the editor's first/last-quarter option.
    if (Array.isArray(opt$$module$synpdf.staffScanBand) && opt$$module$synpdf.staffScanBand.length === 2) {
        var scanStart = Math.max(0, Math.min(1, Number(opt$$module$synpdf.staffScanBand[0])));
        var scanEnd = Math.max(scanStart, Math.min(1, Number(opt$$module$synpdf.staffScanBand[1])));
        if (isFinite(scanStart) && isFinite(scanEnd) && scanEnd > scanStart) {
            // Bands must begin on an RGBA pixel boundary. Fractional byte
            // indices yield undefined pixels/NaN at many render widths.
            loopStartOffset = 4 * Math.floor(scanStart * imageWidth);
            loopEndOffset = 4 * Math.ceil(scanEnd * imageWidth);
        }
    }
    var rgbSums = analysis.rgbSums;
    var rowStartPix = loopStartOffset / 4;
    var rowEndPix = loopEndOffset / 4;
    var rowDenom = 3 * (loopEndOffset - loopStartOffset);
    var sliceSums = analysis.sliceSums;
    var sliceBounds = analysis.sliceBounds;
    if (sliceSums && sliceBounds && sliceBounds.length === 17) {
        var firstSlice = 0;
        while (firstSlice < 16 && sliceBounds[firstSlice] < rowStartPix) firstSlice++;
        var lastSlice = 16;
        while (lastSlice > firstSlice && sliceBounds[lastSlice] > rowEndPix) lastSlice--;
        var preEnd = firstSlice < lastSlice ? sliceBounds[firstSlice] : rowEndPix;
        var postStart = firstSlice < lastSlice ? sliceBounds[lastSlice] : rowEndPix;
        colorIntensityArray = new Array(imageHeight);
        for (currentRow = 0; currentRow < imageHeight; currentRow++) {
            var colorSum = 0;
            var basePix = currentRow * imageWidth;
            for (pixelIndex = basePix + rowStartPix; pixelIndex < basePix + preEnd; pixelIndex++)
                colorSum += rgbSums[pixelIndex];
            var sliceBase = currentRow * 16;
            for (var si = firstSlice; si < lastSlice; si++)
                colorSum += sliceSums[sliceBase + si];
            for (pixelIndex = basePix + postStart; pixelIndex < basePix + rowEndPix; pixelIndex++)
                colorSum += rgbSums[pixelIndex];
            colorIntensityArray[currentRow] = colorSum / rowDenom;
            currentPixelOffset += g;
        }
    } else {
        for (currentRow = 0; currentRow < imageHeight; currentRow++) {  // Go through each row in the image
            var colorSum = 0;  // Initialize colorSum, which will contain sum of pixels' color
            var basePix = currentRow * imageWidth;
            for (pixelIndex = basePix + rowStartPix; pixelIndex < basePix + rowEndPix; pixelIndex++)
                colorSum += rgbSums[pixelIndex];
            avgRowColor = colorSum / rowDenom;  // Get an average color value
            colorIntensityArray.push(avgRowColor);  // Add this value into colorIntensityArray
            currentPixelOffset += g  // Increase currentPixelOffset for the next iteration
        }
    }
    let drawResResult = drawRes$$module$synpdf(colorIntensityArray, imageWidth, imageHeight, imagePixelData, analysis);
    for (drawResResult = countVsys$$module$synpdf(drawResResult, g, imagePixelData, analysis); drawResResult.length && skipn$$module$synpdf;) drawResResult.shift(), --skipn$$module$synpdf;  // Further process the image data
    sliceIndex && (drawResResult = drawResResult.slice(sliceIndex - 1, sliceIndex));  // Slice the results based on parameter 'b'
    if (analysis.skipBarlines) {
        sliceIndex = drawResResult.map(function (system) {
            return system && system.xs ? [system.xs.x1, system.xs.x2] : [];
        });
    } else {
        sliceIndex = findBarLines$$module$synpdf(drawResResult, g, imagePixelData, analysis);  // Find bar lines
    }
    return {
        cxs: drawResResult,  // Return the results
        bxs: sliceIndex
    }
}

function getStaffSystemCenter$$module$synpdf(system) {
    if (!system || !Array.isArray(system.cs) || !system.cs.length) return null;
    var lines = system.cs.map(Number).filter(isFinite).sort(function (a, b) { return a - b; });
    if (!lines.length) return null;
    return (lines[0] + lines[lines.length - 1]) / 2;
}

function getStaffSystemSpatium$$module$synpdf(system) {
    if (!system || !Array.isArray(system.cs) || system.cs.length < 2) return 8;
    var lines = system.cs.map(Number).filter(isFinite).sort(function (a, b) { return a - b; });
    var gaps = [];
    for (var index = 1; index < lines.length; index++) {
        var gap = lines[index] - lines[index - 1];
        if (gap > 0) gaps.push(gap);
    }
    if (!gaps.length) return 8;
    gaps.sort(function (a, b) { return a - b; });
    return gaps[Math.floor(gaps.length / 2)];
}

function getStaffSystemWidth$$module$synpdf(system) {
    if (!system || !system.xs) return 0;
    var x1 = Number(system.xs.x1);
    var x2 = Number(system.xs.x2);
    return isFinite(x1) && isFinite(x2) ? Math.max(0, x2 - x1) : 0;
}

function medianNumber$$module$synpdf(values) {
    var sorted = values.map(Number).filter(isFinite).sort(function (a, b) { return a - b; });
    return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
}

// A scan band can reconstruct five lines from only two peaks. Check disputed
// readings against the printed lines before fitting, pairing or finding bars.
function resolveStaffReadings$$module$synpdf(merged, width, analysis) {
    if (!analysis.rgbSums || !merged.length) return merged;
    var pixels = analysis.rgbSums;
    var pageSpacing = medianNumber$$module$synpdf(merged.map(entry => entry.spacing));
    if (pageSpacing < 3) return merged;

    function eligible(entry) {
        return entry.system.cs.length === 5 && entry.span > 0 && entry.spacing >= 3;
    }
    function overlaps(a, b) {
        var left = Math.max(a.system.xs.x1, b.system.xs.x1);
        var right = Math.min(a.system.xs.x2, b.system.xs.x2);
        return right - left >= 0.65 * Math.max(a.span, b.span);
    }

    // Count short horizontal ink runs, allowing a common vertical shift at
    // each column for scan tilt and a smaller tolerance for line thickness.
    function support(candidate) {
        if (candidate.support !== undefined) return candidate.support;
        var { system, spacing, span } = candidate;
        var radius = Math.max(1, Math.round(spacing * 0.18));
        var shift = Math.ceil(Math.min(spacing, pageSpacing));
        var supported = 0;
        var columns = 13;
        var counts = new Uint8Array(2 * shift + 1);
        for (var col = 0; col < columns; col++) {
            var x = system.xs.x1 + span * (col + 0.5) / columns;
            counts.fill(0);
            for (var line of system.cs) {
                var lastRun = -Infinity;
                for (var dy = -shift - radius; dy <= shift + radius; dy++) {
                    var row = Math.round(line) + dy;
                    var ink = 0;
                    for (var dx = -3; dx <= 3; dx++) {
                        var sample = Math.round(x + dx * spacing / 4);
                        if (sample >= 0 && sample < width && pixels[row * width + sample] < 648) ink++;
                    }
                    if (ink >= 5) lastRun = dy;
                    // The window ending at dy covers the shift dy - radius.
                    if (dy >= -shift + radius && dy - lastRun <= 2 * radius) counts[dy + shift - radius]++;
                }
            }
            if (counts.includes(5)) supported++;
        }
        candidate.support = supported / columns;
        return candidate.support;
    }

    var selected = merged.map(function (current) {
        if (!eligible(current) || current.alternates.length < 2) return current;
        // A distorted primary scan can hide an intact staff from other bands.
        // Require two independent bands to agree before changing the reading.
        var nearby = current.alternates.filter(other => eligible(other) &&
            Math.abs(other.center - current.center) <= 2.5 * pageSpacing && overlaps(current, other));
        var best = current;
        for (var other of nearby) {
            if (Math.abs(other.spacing - current.spacing) < 0.2 * pageSpacing &&
                Math.abs(other.center - current.center) < pageSpacing) continue;
            if (Math.abs(other.spacing - pageSpacing) > 0.2 * pageSpacing ||
                !nearby.some(peer => peer.source !== other.source &&
                    Math.abs(peer.center - other.center) < 0.5 * pageSpacing &&
                    Math.abs(peer.spacing - other.spacing) < 0.15 * pageSpacing)) continue;
            if (support(other) >= 0.6 && support(other) > support(best) &&
                support(other) - support(current) >= 0.4) best = other;
        }
        return best;
    });

    // Never reject an isolated or genuinely printed staff for having few bars.
    // A ghost must have weak line evidence and overlap a strong neighbour.
    return selected.filter(function (candidate) {
        return !eligible(candidate) || !selected.some(other => other !== candidate && eligible(other) &&
                Math.abs(candidate.center - other.center) <= 4.5 * pageSpacing &&
                overlaps(candidate, other) && support(candidate) <= 0.2 && support(other) >= 0.6);
    });
}

function mergeStaffScanPasses$$module$synpdf(passes, pageWidth, analysis) {
    var merged = [];
    var debug = {};

    function appendPageSystems(pageData, source, isBaseline) {
        if (!pageData || !Array.isArray(pageData.cxs)) return;
        debug[source + 'Count'] = pageData.cxs.length;
        pageData.cxs.forEach(function (system, index) {
            var center = getStaffSystemCenter$$module$synpdf(system);
            var spatium = getStaffSystemSpatium$$module$synpdf(system);
            var width = getStaffSystemWidth$$module$synpdf(system);
            var baselineWidths = merged.filter(function (entry) { return entry.isBaseline; })
                .map(function (entry) { return getStaffSystemWidth$$module$synpdf(entry.system); })
                .filter(function (value) { return value > 0; });
            var typicalWidth = medianNumber$$module$synpdf(baselineWidths);
            var minimumAlternateWidth = typicalWidth ? typicalWidth * 0.70 : Number(pageWidth || 0) * 0.55;
            var tooNarrow = !isBaseline && minimumAlternateWidth > 0 && width < minimumAlternateWidth;
            if (tooNarrow) return;
            var entry = {
                system, source, isBaseline, center, spacing: spatium, span: width,
                barlines: Array.isArray(pageData.bxs) ? pageData.bxs[index] : [],
                alternates: []
            };
            var duplicate = !isBaseline && merged.find(function (existing) {
                var tolerance = Math.max(20, Math.round(3 * Math.max(spatium, existing.spacing)));
                return center !== null && existing.center !== null && Math.abs(center - existing.center) <= tolerance;
            });
            if (duplicate) duplicate.alternates.push(entry);
            else merged.push(entry);
        });
    }

    (passes || []).forEach(function (pass, index) {
        appendPageSystems(pass && pass.result, pass && pass.source || ('pass_' + index), index === 0);
    });

    if (analysis) merged = resolveStaffReadings$$module$synpdf(merged, pageWidth, analysis);
    merged.sort(function (a, b) {
        return (getStaffSystemCenter$$module$synpdf(a.system) || 0) -
            (getStaffSystemCenter$$module$synpdf(b.system) || 0);
    });
    return {
        cxs: merged.map(function (entry) { return entry.system; }),
        bxs: merged.map(function (entry) { return entry.barlines; }),
        quarterSources: merged.map(function (entry) { return entry.source; }),
        quarterDebug: Object.assign(debug, {
            addedAlternateCount: merged.filter(function (entry) { return !entry.isBaseline; }).length,
            addedFirstQuarterCount: merged.filter(function (entry) { return entry.source === 'first_quarter'; }).length
        })
    };
}

function runStaffScanPass$$module$synpdf(image, band, firstMode, analysis) {
    opt$$module$synpdf.eerst = firstMode ? 1 : 0;
    opt$$module$synpdf.staffScanBand = band;
    skipn$$module$synpdf = parseInt(opt$$module$synpdf.skipn) || 0;
    return countPix$$module$synpdf(image, 0, analysis);
}

function countPixBothQuarters$$module$synpdf(image, sliceIndex) {
    var analysis = createPageAnalysis$$module$synpdf(image);
    var previousEerst = opt$$module$synpdf.eerst;
    var previousBand = opt$$module$synpdf.staffScanBand;
    var previousSkipn = skipn$$module$synpdf;
    var lastQuarter;
    var firstQuarter;

    try {
        lastQuarter = runStaffScanPass$$module$synpdf(image, [0.75, 1], false, analysis);
        firstQuarter = runStaffScanPass$$module$synpdf(image, [0, 0.25], true, analysis);
    } finally {
        opt$$module$synpdf.eerst = previousEerst;
        opt$$module$synpdf.staffScanBand = previousBand;
        skipn$$module$synpdf = previousSkipn;
    }

    var merged = mergeStaffScanPasses$$module$synpdf([
        { source: 'last_quarter', result: lastQuarter },
        { source: 'first_quarter', result: firstQuarter }
    ], image.width);
    if (sliceIndex) {
        var selectedIndex = Math.max(0, parseInt(sliceIndex) - 1);
        merged.cxs = merged.cxs.slice(selectedIndex, selectedIndex + 1);
        merged.bxs = merged.bxs.slice(selectedIndex, selectedIndex + 1);
        merged.quarterSources = merged.quarterSources.slice(selectedIndex, selectedIndex + 1);
    }
    return merged;
}

function countPixFourQuarters$$module$synpdf(image, sliceIndex) {
    var analysis = createPageAnalysis$$module$synpdf(image);
    var previousEerst = opt$$module$synpdf.eerst;
    var previousBand = opt$$module$synpdf.staffScanBand;
    var previousSkipn = skipn$$module$synpdf;
    var passes;

    try {
        passes = [
            { source: 'last_quarter', result: runStaffScanPass$$module$synpdf(image, [0.75, 1], false, analysis) },
            { source: 'first_quarter', result: runStaffScanPass$$module$synpdf(image, [0, 0.25], true, analysis) },
            { source: 'middle_left_quarter', result: runStaffScanPass$$module$synpdf(image, [0.25, 0.5], true, analysis) },
            { source: 'middle_right_quarter', result: runStaffScanPass$$module$synpdf(image, [0.5, 0.75], true, analysis) }
        ];
    } finally {
        opt$$module$synpdf.eerst = previousEerst;
        opt$$module$synpdf.staffScanBand = previousBand;
        skipn$$module$synpdf = previousSkipn;
    }

    var merged = mergeStaffScanPasses$$module$synpdf(passes, image.width);
    if (sliceIndex) {
        var selectedIndex = Math.max(0, parseInt(sliceIndex) - 1);
        merged.cxs = merged.cxs.slice(selectedIndex, selectedIndex + 1);
        merged.bxs = merged.bxs.slice(selectedIndex, selectedIndex + 1);
        merged.quarterSources = merged.quarterSources.slice(selectedIndex, selectedIndex + 1);
    }
    return merged;
}

function countPixMultiBands$$module$synpdf(image, sliceIndex, scanOptions) {
    var analysis = (scanOptions && scanOptions.analysis) || createPageAnalysis$$module$synpdf(image);
    if (scanOptions && scanOptions.skipBarlines) {
        analysis = Object.assign({}, analysis, { skipBarlines: true });
    }
    var previousEerst = opt$$module$synpdf.eerst;
    var previousBand = opt$$module$synpdf.staffScanBand;
    var previousSkipn = skipn$$module$synpdf;
    var passes;

    try {
        passes = [
            { source: 'last_quarter', result: runStaffScanPass$$module$synpdf(image, [0.75, 1], false, analysis) },
            { source: 'first_quarter', result: runStaffScanPass$$module$synpdf(image, [0, 0.25], true, analysis) },
            { source: 'middle_left_quarter', result: runStaffScanPass$$module$synpdf(image, [0.25, 0.5], true, analysis) },
            { source: 'middle_right_quarter', result: runStaffScanPass$$module$synpdf(image, [0.5, 0.75], true, analysis) },
            { source: 'shifted_left_quarter', result: runStaffScanPass$$module$synpdf(image, [0.125, 0.375], true, analysis) },
            { source: 'scan_01875', result: runStaffScanPass$$module$synpdf(image, [0.1875, 0.4375], true, analysis) },
            { source: 'eighth_0', result: runStaffScanPass$$module$synpdf(image, [0, 0.125], true, analysis) },
        ];
        // Honor the editor's chosen primary scan. In particular, a short cue
        // found by the first-quarter option must not become an alternate that
        // is discarded by the relative-width filter.
        if (previousEerst) {
            var primaryPass = passes[0];
            passes[0] = passes[1];
            passes[1] = primaryPass;
        }
    } finally {
        opt$$module$synpdf.eerst = previousEerst;
        opt$$module$synpdf.staffScanBand = previousBand;
        skipn$$module$synpdf = previousSkipn;
    }

    var merged = mergeStaffScanPasses$$module$synpdf(passes, image.width, analysis);
    if (sliceIndex) {
        var selectedIndex = Math.max(0, parseInt(sliceIndex) - 1);
        merged.cxs = merged.cxs.slice(selectedIndex, selectedIndex + 1);
        merged.bxs = merged.bxs.slice(selectedIndex, selectedIndex + 1);
        merged.quarterSources = merged.quarterSources.slice(selectedIndex, selectedIndex + 1);
    }
    return merged;
}

// Grouped detections may contain a second reading inside an existing system.
// Resolve the complete connected component, including nested/chain overlaps,
// before it can become another editable system. Keep the largest reading's bars.
function mergeOverlappingStaffSystems$$module$synpdf(pageData) {
    function edges(system, side) {
        var lines = side === 'left' ? system.csl : system.csr;
        return Array.isArray(lines) && lines.length === system.cs.length ? lines : system.cs;
    }
    function lineAt(system, index, x) {
        var xs = system.xs;
        var t = Math.max(0, Math.min(1, (x - xs.x1) / (xs.x2 - xs.x1 || 1)));
        var left = edges(system, 'left'), right = edges(system, 'right');
        return left[index] + t * (right[index] - left[index]);
    }
    function overlaps(a, b) {
        var left = Math.max(a.xs.x1, b.xs.x1), right = Math.min(a.xs.x2, b.xs.x2);
        if (right <= left) return false;
        return [left, right].some(function (x) {
            return Math.min(lineAt(a, a.cs.length - 1, x), lineAt(b, b.cs.length - 1, x)) >
                Math.max(lineAt(a, 0, x), lineAt(b, 0, x));
        });
    }
    function height(system) {
        return Math.max.apply(null, edges(system, 'left').concat(edges(system, 'right'))) -
            Math.min.apply(null, edges(system, 'left').concat(edges(system, 'right')));
    }
    var entries = pageData.cxs.map(function (system, index) {
        return { system: system, bars: pageData.bxs && pageData.bxs[index], sourceHeight: height(system) };
    });
    var changed = false;
    for (var i = 0; i < entries.length; i++) {
        for (var j = i + 1; j < entries.length; j++) {
            var current = entries[i], next = entries[j];
            if (!overlaps(current.system, next.system)) continue;
            var xs = { x1: Math.min(current.system.xs.x1, next.system.xs.x1),
                x2: Math.max(current.system.xs.x2, next.system.xs.x2) };
            var rows = [];
            [current.system, next.system].forEach(function (system) {
                system.cs.forEach(function (_, index) {
                    var left = lineAt(system, index, xs.x1), right = lineAt(system, index, xs.x2);
                    rows.push({ mid: (left + right) / 2, left: left, right: right });
                });
            });
            rows.sort(function (a, b) { return a.mid - b.mid; });
            rows = rows.filter(function (row, index) {
                return !index || row.mid !== rows[index - 1].mid || row.left !== rows[index - 1].left || row.right !== rows[index - 1].right;
            });
            // Crossing/sloping readings still need the union at both edges.
            rows[0] = { left: Math.min.apply(null, rows.map(function (row) { return row.left; })),
                right: Math.min.apply(null, rows.map(function (row) { return row.right; })) };
            rows[rows.length - 1] = { left: Math.max.apply(null, rows.map(function (row) { return row.left; })),
                right: Math.max.apply(null, rows.map(function (row) { return row.right; })) };
            [rows[0], rows[rows.length - 1]].forEach(function (row) { row.mid = (row.left + row.right) / 2; });
            if (current.system.cs.length === 2 && next.system.cs.length === 2) {
                rows = [rows[0], rows[rows.length - 1]];
            }
            var source = current.sourceHeight >= next.sourceHeight ? current : next;
            current.system = Object.assign({}, source.system, { xs: xs,
                cs: rows.map(function (row) { return row.mid; }),
                csl: rows.map(function (row) { return row.left; }),
                csr: rows.map(function (row) { return row.right; }) });
            current.bars = source.bars;
            current.sourceHeight = source.sourceHeight;
            entries.splice(j, 1);
            // The expanded envelope can overlap an earlier entry too.
            i = -1;
            changed = true;
            break;
        }
    }
    if (!changed) return false;
    entries.sort(function (a, b) { return a.system.cs[0] - b.system.cs[0]; });
    pageData.cxs = entries.map(function (entry) { return entry.system; });
    if (pageData.bxs) pageData.bxs = entries.map(function (entry) { return entry.bars; });
    return true;
}

function countVsys$$module$synpdf(a, b, c, analysis) {
    var rgbSums = analysis && analysis.rgbSums;
    if (!Number.isFinite(b) || b <= 0 || b % 4 !== 0 || !Array.isArray(a)) return [];
    var pixelRows = Math.floor((rgbSums ? rgbSums.length * 4 : (c ? c.length : 0)) / b);
    // Low thresholds can reconstruct noise as a staff outside the image.
    // Reading those rows produces NaN column profiles, not usable boundaries.
    a = a.filter(function (lines) {
        return Array.isArray(lines) && lines.length >= 2 && lines.every(function (y, index) {
            return Number.isFinite(y) && Math.round(y) >= 0 && Math.round(y) < pixelRows &&
                (index === 0 || y > lines[index - 1]);
        }) && Math.round(lines[lines.length - 1]) > Math.round(lines[0]);
    });
    if (!opt$$module$synpdf.onestf) {
        var grouped = { cxs: a.map(function (lines) { return { cs: lines, xs: { x1: 0, x2: b / 4 } }; }) };
        mergeOverlappingStaffSystems$$module$synpdf(grouped);
        a = grouped.cxs.map(function (system) { return system.cs; });
    }
    witArr$$module$synpdf = [];
    var d, e, f, g = [],
        p = [],
        m = [];
    var imgW = b / 4;
    var colSums = new Uint32Array(imgW);
    var hBuf = new Float64Array(imgW);
    var vsysCache = analysis && analysis.vsysCache;
    for (f = 0; f < a.length; ++f) {
        var n = Math.round(a[f][0]);
        var l = Math.round(a[f][a[f].length - 1]);
        var cacheKey = vsysCache ? (n + ',' + l) : null;
        var cachedEntry = vsysCache ? vsysCache[cacheKey] : null;
        if (!cachedEntry) {
            colSums.fill(0);
            if (rgbSums) {
                for (var rowY = n; rowY < l; ++rowY) {
                    var rowOff = rowY * imgW;
                    for (var colX = 0; colX < imgW; ++colX) colSums[colX] += rgbSums[rowOff + colX];
                }
            } else {
                for (var rowY = n; rowY < l; ++rowY) {
                    var byteRowOff = rowY * b;
                    for (var colX = 0, byteX = 0; colX < imgW; ++colX, byteX += 4) {
                        var pxOff = byteRowOff + byteX;
                        colSums[colX] += c[pxOff] + c[pxOff + 1] + c[pxOff + 2];
                    }
                }
            }
            var denomH = 3 * (l - n);
            var maxH = 0;
            for (var colX = 0; colX < imgW; ++colX) {
                var val = colSums[colX] / denomH;
                hBuf[colX] = val;
                if (val > maxH) maxH = val;
            }
            var midStart = Math.floor(imgW / 2);
            var midEnd = midStart + midStart / 2;
            var whiteMidCount = 0;
            for (d = midStart; d < midEnd; d++) {
                if (hBuf[d] > maxH - 10) whiteMidCount += 1;
            }
            var spans = [];
            for (d = 0; d < imgW;) {
                // Invalid pixels must advance too. Otherwise both comparisons
                // with NaN fail and the scan repeats forever at the same column.
                if (!Number.isFinite(hBuf[d]) || hBuf[d] > maxH - 15) d += 1;
                else {
                    for (e = d; d < imgW && hBuf[d] <= maxH - 5;) d += 1;
                    spans.push([e, d - 1]);
                }
            }
            // A narrow vertical white dropout (e.g. a 1-2px scan streak) must
            // not clip a staff when substantial ink resumes right after it.
            var maxGap = Math.max(2, Math.round(imgW * 0.002));
            var bestSpan = null;
            var bestSpanLen = -1;
            for (var sIdx = 0; sIdx < spans.length; sIdx++) {
                var runStart = spans[sIdx][0];
                var runEnd = spans[sIdx][1];
                var runDark = runEnd - runStart + 1;
                while (sIdx + 1 < spans.length) {
                    var candIdx = sIdx + 1;
                    var candGap = spans[candIdx][0] - runEnd - 1;
                    if (candGap > maxGap) break;
                    var candEnd = spans[candIdx][1];
                    var candDark = candEnd - spans[candIdx][0] + 1;
                    while (candDark < Math.max(2, candGap * 2) && candIdx + 1 < spans.length) {
                        var extraGap = spans[candIdx + 1][0] - candEnd - 1;
                        if (candGap + extraGap > maxGap) break;
                        candGap += extraGap;
                        candIdx += 1;
                        candEnd = spans[candIdx][1];
                        candDark += candEnd - spans[candIdx][0] + 1;
                    }
                    var minSupport = Math.max(2, candGap * 2);
                    if (runDark < minSupport || candDark < minSupport) break;
                    runEnd = candEnd;
                    runDark += candDark;
                    sIdx = candIdx;
                }
                var spanLen = runEnd - runStart;
                if (spanLen > bestSpanLen) {
                    bestSpanLen = spanLen;
                    bestSpan = [runStart, runEnd];
                }
            }
            cachedEntry = { k: maxH, whiteMidCount: whiteMidCount, span: bestSpan };
            if (vsysCache) vsysCache[cacheKey] = cachedEntry;
        }
        if (!(5 < cachedEntry.whiteMidCount) || opt$$module$synpdf.eerst) {
            if (!cachedEntry.span) continue;
            g.push(a[f]);
            witArr$$module$synpdf.push(cachedEntry.k * opt$$module$synpdf.zwgrens);
            m.push({
                x1: cachedEntry.span[0],
                x2: cachedEntry.span[1]
            });
        }
    }
    a = g;
    g = [];
    if (0 == a.length) return a;
    if (opt$$module$synpdf.onestf && 0 != opt$$module$synpdf.drmpl2) {
        for (f = 0; f < a.length; ++f) g.push({
            cs: a[f],
            xs: m[f]
        });
        return g;
    }
    var vsysGapCache = analysis && analysis.vsysGapCache;
    for (f = 0; f < a.length - 1; ++f) {
        l = Math.round(a[f][a[f].length - 1]);
        n = Math.round(a[f + 1][0]);
        var gapKey = vsysGapCache ? (l + ',' + n) : null;
        var gapVal = vsysGapCache ? vsysGapCache[gapKey] : undefined;
        if (gapVal === undefined) {
            colSums.fill(0);
            if (rgbSums) {
                for (var gapRow = l; gapRow < n; ++gapRow) {
                    var gapRowOff = gapRow * imgW;
                    for (var gapCol = 0; gapCol < imgW; ++gapCol) colSums[gapCol] += rgbSums[gapRowOff + gapCol];
                }
            } else {
                for (var gapRow = l; gapRow < n; ++gapRow) {
                    var gapByteOff = gapRow * b;
                    for (var gapCol = 0, gapByteX = 0; gapCol < imgW; ++gapCol, gapByteX += 4) {
                        var gapPxOff = gapByteOff + gapByteX;
                        colSums[gapCol] += c[gapPxOff] + c[gapPxOff + 1] + c[gapPxOff + 2];
                    }
                }
            }
            var gapDenom = 3 * (n - l);
            for (var gapCol = 0; gapCol < imgW; ++gapCol) hBuf[gapCol] = colSums[gapCol] / gapDenom;
            e = hBuf[0];
            gapVal = 0;
            for (d = 0; d < imgW; d++) {
                var curH = hBuf[d];
                var diffH = Math.abs(curH - e);
                if (10 < diffH && diffH > gapVal) gapVal = diffH;
                e = curH;
            }
            if (vsysGapCache) vsysGapCache[gapKey] = gapVal;
        }

        // Every staff pair needs an entry, including gaps without a connector.
        // Omitting zero shifts every subsequent grouping decision to another gap.
        p.push(gapVal);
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

function findBarLines$$module$synpdf(a, b, c, analysis) {
    // Score exact columns: the tolerant candidate profile also sees ink to its
    // right and therefore cannot supply the printed stroke's center.
    function centerOnInk(candidate, scores, spacing) {
        var radius = Math.max(2, Math.round(spacing * 0.5));
        var left = Math.max(0, candidate - radius);
        var right = Math.min(scores.length - 1, candidate + radius);
        var best = candidate, peak = 0;
        for (var column = left; column <= right; column++) {
            if (scores[column] > peak) { peak = scores[column]; best = column; }
        }
        if (peak <= 0) return candidate;
        var first = best, last = best;
        while (first > left && scores[first - 1] >= peak * 0.95) first--;
        while (last < right && scores[last + 1] >= peak * 0.95) last++;
        return Math.round((first + last) / 2);
    }
    var rgbSums = analysis && analysis.rgbSums;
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
        var v = Math.round(t[0]);
        var w = Math.round(t[t.length - 1]);
        var C = (v - l) * b;
        var z = v * b;
        var A = w * b;
        var D = (w + l) * b;
        t = [];
        var y = [];
        var exactBlack = [];
        for (f = 0; f < b; f += 4) {
            var B = e = 0;
            var strictBlack = 0;
            var x, E;
            if (rgbSums) {
                for (g = (C + f) / 4; g < (z + f) / 4; g += b / 4) e += rgbSums[g];
                for (g = (z + f) / 4; g < (A + f) / 4; g += b / 4) {
                    x = rgbSums[g];
                    E = rgbSums[g + 1];
                    B += Math.min(x, E) < k ? 1 : 0;
                    strictBlack += x < k ? 1 : 0;
                    e += x;
                }
                for (g = (A + f) / 4; g < (D + f) / 4; g += b / 4) e += rgbSums[g];
            } else {
                for (g = C + f; g < z + f; g += b) e += c[g] + c[g + 1] + c[g + 2];
                for (g = z + f; g < A + f; g += b) {
                    x = c[g] + c[g + 1] + c[g + 2];
                    E = c[g + 4] + c[g + 5] + c[g + 6];
                    B += Math.min(x, E) < k ? 1 : 0;
                    strictBlack += x < k ? 1 : 0;
                    e += x;
                }
                for (g = A + f; g < D + f; g += b) e += c[g] + c[g + 1] + c[g + 2];
            }
            t.push(e / (3 * (w - v + 2 * l)));
            y.push(B);
            exactBlack.push(strictBlack)
        }
        f = y.slice(q, u);
        f.sort(function (a, b) {
            return b - a
        });
        k = f[0];
        w = v = 0;

        // Restore adaptive whitespace calculation
        // This scans the staff to find the "best" whitespace markers (v = left max, w = right max)
        // to serve as a baseline for what a clear barline looks like.
        for (f = q; f < u; f++) q = y[f], q > k * p && (t[f - n] > v && (v = t[f - n]), t[f + n] > w && (w = t[f + n]));
        // Initialize barlines array with start of system
        e = [r.x1];
        u = e[0];
        for (f = 5; f < t.length - 5; f++) {
            q = y[f];
            if (q > k * p && t[f - n] > v * m && t[f + n] > w * m && f - u > 3 * spatium$$module$synpdf) {
                var centered = centerOnInk(f, exactBlack, spatium$$module$synpdf);
                if (centered - u > 3 * spatium$$module$synpdf) { e.push(centered); u = centered; }
            }
        }
        r.x2 - u > 3 * spatium$$module$synpdf && e.push(r.x2);
        h.push(e)
    }
    return h
}

function markNarrowMeasure$$module$synpdf(element, measure) {
    if (measure.endMarker || (measure.split && measure.w > 0) || measure.w > 3 * deMetriek$$module$synpdf[0] / 1000) return;
    const scale = getPdfViewScale$$module$synpdf();
    const width = 8 / scale;
    element.attr('data-narrow-measure', 'true').css({
        left: measure.x - Math.max(0, width - measure.w) / 2,
        width: Math.max(width, measure.w),
        background: 'rgba(220,38,38,0.8)',
        outline: (2 / scale) + 'px solid #dc2626',
        clipPath: 'none'
    });
}

function maatStrepen$$module$synpdf() {
    function drawMeasure(b, color) {
        // A clip path cannot paint beyond its element. Enclose both complete
        // edges while leaving the measure's logical x and width unchanged.
        var left = b.leftPath || { xs: [b.x, b.x], ys: [b.ytl, b.ybl] };
        var right = b.rightPath || { xs: [b.x + b.w, b.x + b.w], ys: [b.ytr, b.ybr] };
        var x0 = Math.min(...left.xs, ...right.xs);
        var x1 = Math.max(...left.xs, ...right.xs);
        var element = $('<div class="maten"/>').css({
            background: color, left: x0, top: b.y, width: x1 - x0, height: b.h
        });
        if ([b.ytl, b.ytr, b.ybl, b.ybr].every(Number.isFinite)) {
            function points(edge, top, bottom) {
                return edge.xs.map(function (x, i) {
                    var y = i === 0 ? top : i === edge.xs.length - 1 ? bottom : edge.ys[i];
                    return (x - x0) + 'px ' + (y - b.y) + 'px';
                });
            }
            var polygon = points(left, b.ytl, b.ybl).reverse().concat(points(right, b.ytr, b.ybr));
            element.css({ clipPath: 'polygon(' + polygon.join(',') + ')' });
        }
        markNarrowMeasure$$module$synpdf(element, b);
        $("#notation").append(element);
    }
    $(".maten").remove();
    if (!opt$$module$synpdf.advncd) return;
    var purple = "rgba(180, 100, 255, 0.35)";
    deMaten$$module$synpdf.forEach(function (measure, index) {
        drawMeasure(measure, measure.split ? purple : (index & 1 ? "rgba(0,255,0,0.2)" : "rgba(0,0,255,0.2)"));
        if (measure.linkedBoxes) measure.linkedBoxes.forEach(function (linked) { drawMeasure(linked, purple); });
    });
}

function drawStaffLines$$module$synpdf() {
    $(".staff-debug-line, .tacet-label").remove();
    if (opt$$module$synpdf.advncd) {
        // Keep the overlay geometry in the same pixels as the canvas.
        var canvas = $("canvas")[0];
        if (!canvas) return;

        // Staff overlays and the canvas share the same view zoom.
        var scaleFactor = 1;

        // Draw detected staff lines in red
        Cs$$module$synpdf.forEach(function (staff) {
            if (Array.isArray(staff.tacetXs)) {
                staff.tacetXs.forEach(function (x) {
                    const bottom = typeof getSystemTopBottomAtX === 'function'
                        ? getSystemTopBottomAtX(staff, x).bottom : Math.max(...staff.cs);
                    $("#notation").append($('<span class="tacet-label">TACET</span>').css({
                        position: 'absolute', left: x, top: bottom, pointerEvents: 'none',
                        transform: 'translateX(-50%) scale(' + (1 / getPdfViewScale$$module$synpdf()) + ')',
                        transformOrigin: 'top center', zIndex: 5, background: '#11645e', color: '#fff',
                        font: 'bold 11px/16px sans-serif', padding: '0 5px', borderRadius: '3px'
                    }));
                });
            }
            staff.cs.forEach(function (yPos) {
                // Scale Y position to match displayed canvas
                var scaledYPos = yPos * scaleFactor;

                var line = $('<div class="staff-debug-line"/>').css({
                    position: 'absolute',
                    background: 'rgba(255, 0, 0, 0.0)', // Transparent (Hidden)
                    left: 0,
                    top: scaledYPos,
                    width: '100%',
                    height: '2px',
                    pointerEvents: 'none',
                    zIndex: 9999
                });
                $("#notation").append(line);
            });
        });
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

    // A new document starts with normal system detection, even after running
    // single-staff CNN processing on the previous document.
    opt$$module$synpdf.onestf = 0;
    adv_parms$$module$synpdf = {};
    $("#menu input#onestf").prop("checked", false);

    pdfFnm$$module$synpdf = selectedFile.name;
    scoreFnm$$module$synpdf = selectedFile.name.split(".")[0];

    reader.readAsArrayBuffer(selectedFile);
}

var activeJpegBlobUrl$$module$synpdf = null;
var activeMediaBlobUrl$$module$synpdf = null;

function readMedia$$module$synpdf(a, b) {
    if (activeMediaBlobUrl$$module$synpdf) {
        try { window.URL.revokeObjectURL(activeMediaBlobUrl$$module$synpdf); } catch (_err) { /* ignore */ }
        activeMediaBlobUrl$$module$synpdf = null;
    }
    if ("dbx" == a) {
        a = b[0];
        b = a.link;
    } else {
        a = "dd" == a ? b[0] : $("#mknp").prop("files")[0];
        b = window.URL.createObjectURL(a);
        activeMediaBlobUrl$$module$synpdf = b;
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
        $('#database-menus').hide();
        $("#yubid")[0].checkValidity() ? (opt$$module$synpdf.yubvid = $("#yubid").val(), setPlayer$$module$synpdf("", "")) : alert("The youtube video id should be 11 characters long,\neach from 'A' to 'Z', 'a' to 'z', '0' to '9', '-' or '_'")
    }
}

function initPbRates$$module$synpdf(a, b, c) {
    for (pbrates$$module$synpdf = []; a <= b + .001; a += c) a = Math.round(100 * a) / 100, pbrates$$module$synpdf.push(a)
}

function medbtnSwitch$$module$synpdf() {
    var a = $("#yubuse").prop("checked");
    $("#medlbl").css("display", a ? "none" : "block");
    $("#yvdlbl").css("display", a ? "block" : "none")
}

function yubApiReady$$module$synpdf() {
    ybplayer$$module$synpdf = new YT.Player("vidyub", {
        playerVars: {
            disablekb: 1 // keyboard controls mess up measure nav
        },
        events: {
            onReady: function () {
                $("#yubuse").prop("checked", !0);
                medbtnSwitch$$module$synpdf();
                yubload$$module$synpdf()
            },
            onStateChange: function (a) {
                a.data == YT.PlayerState.PLAYING ? (dummyPlayer$$module$synpdf.setKlok(tick$$module$synpdf, 100), setSpeed$$module$synpdf(0), setPauseState$$module$synpdf(!1)) : (dummyPlayer$$module$synpdf.clearKlok(), setPauseState$$module$synpdf(!0));
                a.data == YT.PlayerState.CUED && setNotationHeight$$module$synpdf()
            }
        }
    })
}

function yubload$$module$synpdf(a) {
    function b(a) {
        $("#yubuse").attr("disabled", a);
        $("#yublbl").css("color", a ? "#aaa" : "#000");
        $("#yubload").toggle(a)
    }
    a && (onYouTubeAPIContinue$$module$synpdf = a);
    "undefined" == typeof YT ? (b(!0), $("#yubuse").prop("checked", !1), $.getScript("https://www.youtube.com/iframe_api")) : (b(!1), onYouTubeAPIContinue$$module$synpdf())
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
        elmed$$module$synpdf = ybplayer$$module$synpdf;
        /// pbrates$$module$synpdf = elmed$$module$synpdf.getAvailablePlaybackRates();     ///COMMENTING OUT ALLOWS YOUTUBE RATES AT 0.05 SPEED INCREMENT
        setSpeed$$module$synpdf(0);
        setNotationHeight$$module$synpdf();
        elmed$$module$synpdf.cueVideoById({
            videoId: opt$$module$synpdf.yubvid,
            startSeconds: c
        })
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
        $("#notation").offset();
        opt$$module$synpdf.offrol = (100 * ((b ? a.originalEvent.touches[0].clientY : a.clientY) - dottedHeight$$module$synpdf / 2) / document.body.clientHeight).toFixed(2) + "%";
        $("#rollijn").css("top", opt$$module$synpdf.offrol);
        msc_wz$$module$synpdf && msc_wz$$module$synpdf.setTmargin()
    });
    c.on(b ? "touchend" : "mouseup", function (a) {
        c.off("mousemove touchmove mouseup touchend");
        $("#rollijn").toggleClass("rolgroen")
    })
}

function setSpeed$$module$synpdf(a) {
    if (2 == a) {
        a = $("#speed").val();
        var b = a - opt$$module$synpdf.speed;
        .06 >= Math.abs(b) ? a = 0 < b ? 1 : -1 : (opt$$module$synpdf.speed = a, a = 0)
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
    elmed$$module$synpdf && yubchk$$module$synpdf && elmed$$module$synpdf.setPlaybackRate(opt$$module$synpdf.speed)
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
    if (elmed$$module$synpdf) {
        var c = a.split(":"),
            d = "true" == c[0],
            e = parseFloat(c[1]);
        // Barline editing has no audio clock. Keep explicit measure navigation,
        // but ignore playback commands from Space, score clicks, or messages.
        if (d && elmed$$module$synpdf === dummyPlayer$$module$synpdf) return;
        c = "true" == c[2];
        var f = yubchk$$module$synpdf ? elmed$$module$synpdf.getPlayerState() : 0,
            g = yubchk$$module$synpdf ? 1 != f : elmed$$module$synpdf.paused;
        yubchk$$module$synpdf ? 5 != f && elmed$$module$synpdf.seekTo(e, !0) : elmed$$module$synpdf.currentTime = e;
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
    msc_wz$$module$synpdf && (msc_wz$$module$synpdf.paused = a, $("#knop").val(a ? "Play" : "Pause"), $("#sync_out").css("background", a ? "" : "#ff0"), $("#vidyub, #vid").blur(), sendMsg$$module$synpdf(a ? "paused" : "playing"))
}

function pauseer$$module$synpdf() {
    yubchk$$module$synpdf ? 1 == elmed$$module$synpdf.getPlayerState() && elmed$$module$synpdf.pauseVideo() : elmed$$module$synpdf.paused || elmed$$module$synpdf.pause()
}

//Global scroll position variable
let initialScrollTop = window.scrollY; // Store the initial scroll position

// Global shortcuts must leave form controls and IME input to the browser.
function isEditorKeyboardInput(event) {
    var originalEvent = event.originalEvent || event;
    if (originalEvent.isComposing || originalEvent.keyCode === 229) return true;
    return [event.target, document.activeElement].some(function (element) {
        return element && (
            element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' ||
            element.tagName === 'SELECT' || element.isContentEditable
        );
    });
}

function updatePdfWidthLabel$$module$synpdf() {
    var output = document.getElementById('pdf-width-value');
    if (output) {
        output.value = Math.round(opt$$module$synpdf.fixwd);
        output.textContent = Math.round(opt$$module$synpdf.fixwd) + ' px';
    }
}

function getPdfViewScale$$module$synpdf() {
    var width = typeof deMetriek$$module$synpdf !== 'undefined' && deMetriek$$module$synpdf
        ? Number(deMetriek$$module$synpdf[0]) : Number(opt$$module$synpdf.fixwd);
    var zoom = Number(opt$$module$synpdf.viewZoom);
    if (!Number.isFinite(zoom) || zoom <= 0) zoom = 0.5;
    // Zoom is relative to the native 2000px page, independent of analysis width.
    return zoom * 2000 / (width > 0 ? width : 2000);
}

function applyPdfViewZoom$$module$synpdf() {
    var zoom = Number(opt$$module$synpdf.viewZoom) || 0.5;
    var output = document.getElementById('pdf-zoom-value');
    if (output) output.textContent = Math.round(zoom * 100) + '%';
    var notation = document.getElementById('notation');
    if (!notation) return;
    if (!document.getElementById('pdf-view-zoom-style')) {
        var style = document.createElement('style');
        style.id = 'pdf-view-zoom-style';
        // Keep the viewport and its scrollbars at normal size. The canvas and
        // all current/future overlays share the same layout-aware zoom.
        style.textContent = '#notation > :not(#rollijn) { zoom: var(--pdf-view-scale, 1); }';
        document.head.appendChild(style);
    }
    var previousZoom = Number(notation.dataset.pdfViewZoom) || zoom;
    var scale = getPdfViewScale$$module$synpdf();
    var previousScale = Number(notation.dataset.pdfViewScale) || scale;
    var scrollLeft = notation.scrollLeft, scrollTop = notation.scrollTop;
    notation.style.setProperty('--pdf-view-scale', scale);
    notation.dataset.pdfViewZoom = zoom;
    notation.dataset.pdfViewScale = scale;
    notation.scrollLeft = scrollLeft * zoom / previousZoom;
    notation.scrollTop = scrollTop * zoom / previousZoom;
    if (typeof msc_wz$$module$synpdf !== 'undefined' && msc_wz$$module$synpdf && Number.isFinite(msc_wz$$module$synpdf.tmargin)) {
        msc_wz$$module$synpdf.tmargin *= previousScale / scale;
    }
}

function changePdfViewZoom$$module$synpdf(direction) {
    var zoom = Number(opt$$module$synpdf.viewZoom) || 0.5;
    var nextZoom = Math.max(0.2, Math.min(2, Math.round((zoom + direction * 0.1) * 100) / 100));
    if (nextZoom === zoom) return false;
    opt$$module$synpdf.viewZoom = nextZoom;
    applyPdfViewZoom$$module$synpdf();
    return true;
}

function setPdfDetectionWidth$$module$synpdf(value) {
    var increaseButton = document.getElementById('pdf-width-increase');
    if (rendering$$module$synpdf || (increaseButton && increaseButton.disabled)) return false;
    var width = Number(opt$$module$synpdf.fixwd) || 2000;
    var nextWidth = Number(value);
    if (!Number.isFinite(nextWidth) || nextWidth < 500 || nextWidth > 4000) {
        updatePdfWidthLabel$$module$synpdf();
        return false;
    }
    nextWidth = Math.round(nextWidth);
    if (nextWidth === width) return false;
    opt$$module$synpdf.fixwd = nextWidth;
    opt$$module$synpdf.manualPageWidth = true;
    $('#fixwd').val(nextWidth);
    updatePdfWidthLabel$$module$synpdf();
    if (pdfDoc$$module$synpdf && (pdfDoc$$module$synpdf.numPages || pdfDoc$$module$synpdf.src)) {
        // A width change scales existing reviewed metrics. It must not cause
        // compPage to rescan the displayed page and replace manual corrections.
        pageNumChanged$$module$synpdf = 1;
        resizePdfSyn$$module$synpdf();
    }
    return true;
}

function changePdfWidth$$module$synpdf(direction) {
    return setPdfDetectionWidth$$module$synpdf((Number(opt$$module$synpdf.fixwd) || 2000) + direction * 20);
}

function keyDown$$module$synpdf(a) {
    if (isEditorKeyboardInput(a)) return;
    // Preserve Ctrl+, / Ctrl+. for sync offsets; leave other modified keys alone.
    if (a.altKey || a.metaKey || (a.ctrlKey &&
        !(opt$$module$synpdf.synbox && (a.key === ',' || a.key === '.')))) return;
    var b = a.key,
        c = 1;
    switch (b) {
        case "ArrowLeft":
        case "Left":
            msc_wz$$module$synpdf && msc_wz$$module$synpdf.goMsre(0, a);
            break;
        case "ArrowRight":
        case "Right":
            msc_wz$$module$synpdf && msc_wz$$module$synpdf.goMsre(1, a);
            break;
        case "ArrowUp":
        case "Up":
            msc_wz$$module$synpdf && msc_wz$$module$synpdf.goUpDown(0, 0, a);
            break;
        case "ArrowDown":
        case "Down":
            msc_wz$$module$synpdf && msc_wz$$module$synpdf.goUpDown(1, 0, a);
            break;
        case "PageUp":
        case "PageDown":
            if (opt$$module$synpdf.advncd && !msc_wz$$module$synpdf && pdfDoc$$module$synpdf && pdfDoc$$module$synpdf.numPages) {
                var previousPage = Number(opt$$module$synpdf.pagenum);
                opt$$module$synpdf.pagenum = previousPage + (b === "PageDown" ? 1 : -1);
                setPagenum$$module$synpdf(previousPage);
            } else if (msc_wz$$module$synpdf) {
                msc_wz$$module$synpdf.goUpDown(b === "PageDown" ? 1 : 0, 1, a);
            }
            break;
        case "Spacebar":
        case " ":
            a.preventDefault &&
                a.preventDefault();
            if (!elmed$$module$synpdf) break;
            var d = yubchk$$module$synpdf ? elmed$$module$synpdf.getCurrentTime() : elmed$$module$synpdf.currentTime;
            playPause2$$module$synpdf(!0, d);
            break;
        case "f":
            $("#btns").click();
            break;
        case "h":
            $("#help").toggleClass("showhlp");
            break;
        case "l":
            $("#lncsr").click();
            break;
        case "m":
            $("#menu").toggle();
            break;
        case "+":
        case "=":
            a.preventDefault && a.preventDefault();
            changePdfViewZoom$$module$synpdf(1);
            break;
        case "-":
        case "_":
            a.preventDefault && a.preventDefault();
            changePdfViewZoom$$module$synpdf(-1);
            break;
        case "Escape":
            $("#menu, #saveDlg").toggle(!1);
            $("#help").toggleClass("showhlp", !1);
            break;
        case "r":
            disableScrollingCheck = 1;
            initialScrollTop = window.scrollY;
            element = document.getElementById('notation');
            element.style.overflowY = 'visible';
            element.style.overflowX = 'visible';
            var storedMetricData = MetricStore.getStoredMetricData();
            if (storedMetricData) {
                deMetriek$$module$synpdf = storedMetricData;
            }
            setPagenum$$module$synpdf(opt$$module$synpdf.pagenum);
            break;


        default:
            c = 0
    }
    if (opt$$module$synpdf.synbox && msc_wz$$module$synpdf && !c) {
        switch (b) {
            case "b":
            case "c":
                msc_wz$$module$synpdf.keySync(b);
                break;
            case ".":
                a.ctrlKey ? msc_wz$$module$synpdf.changeOffset(gFac$$module$synpdf) : msc_wz$$module$synpdf.changeTimesKeyb(gFac$$module$synpdf);
                break;
            case ",":
                a.ctrlKey ? msc_wz$$module$synpdf.changeOffset(-gFac$$module$synpdf) : msc_wz$$module$synpdf.changeTimesKeyb(-gFac$$module$synpdf);
                break;
            case "w":
                saveTiming$$module$synpdf();
                break;
            case "Backspace":
                resetTiming$$module$synpdf();
                break;
            case "g":
                repMaten$$module$synpdf.splice(-1), msc_wz$$module$synpdf.drawRepTokens()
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
    if (pdfDoc$$module$synpdf && pdfDoc$$module$synpdf.pdfInfo && !pdfData$$module$synpdf) pdfDoc$$module$synpdf.getData().then(function (a) {
        pdfData$$module$synpdf = a;
        saveTiming$$module$synpdf()
    });
    else {
        var c = opt$$module$synpdf.wpdf && pdfData$$module$synpdf ? "pdf_data = " + bin2txt$$module$synpdf(pdfData$$module$synpdf) +
            ";\n" : "";
        c = opt$$module$synpdf.wpdf && jpgData$$module$synpdf ? "jpg_data = " + bin2txt$$module$synpdf(jpgData$$module$synpdf) + ";\n" : c;
        var d = 'media_file = "' + (yubchk$$module$synpdf ? "" : mediaFnm$$module$synpdf) + '";\n';
        var e = "msc_tracks = " + (msc_tracks$$module$synpdf ? JSON.stringify(msc_tracks$$module$synpdf) : '""') + ";\n";
        var f = "undefined" != typeof msc_credits$$module$synpdf ? "msc_credits = " + JSON.stringify(msc_credits$$module$synpdf) + ";\n" : "";
        var g = "offset_js = " + offset$$module$synpdf.toFixed(2) + ";\n";
        opt$$module$synpdf.synbox =
            0;
        opt$$module$synpdf.lastSynced = lastSynced$$module$synpdf;
        var p = a("opt = " + JSON.stringify(opt$$module$synpdf) + ";\n");
        var m = annots$$module$synpdf.length ? "annots = " + JSON.stringify(annots$$module$synpdf) + ";\n" : "";
        var n = lpRec$$module$synpdf.loopBtn ? "lpRec = " + JSON.stringify(lpRec$$module$synpdf) + ";\n" : "";
        var l = a("times_arr = " + JSON.stringify(deTijden$$module$synpdf) + ";\n");
        var h = a("metric_arr = " + JSON.stringify(deMetriek$$module$synpdf) + ";\n");
        var k = a("adv_settings = " + JSON.stringify(adv_parms$$module$synpdf) +
            ";\n");
        l = '//########################################\n//# This page contains score data, timing data and the media file path. Save it as a javascipt file in\n//# the same folder as synpdf.html. Synpdf preloads score and media when it is opened with the\n//# file name as parameter in the url, for example: http://your.domain.org/synpdf.html?file_name.js\n//# Also works locally with file:///path/to/synpdf.html?file_name.js\n//# **** You may have to correct the path to the media file below! (media_file="...";) ****\n//########################################\n//#\n' +
            (b + d + e + f + g + p + m + n + l + k + h + c + "\n");
        var r = "data:text/plain;charset=utf-8;base64," + btoa(unescape(encodeURIComponent(l)));
        $("#drpuse").prop("checked") ? ($("#err").text(""), Dropbox.save(r, scoreFnm$$module$synpdf + ".js", {
            success: function () {
                $("#err").text('"' + scoreFnm$$module$synpdf + '.js" saved to your Dropbox.\n')
            },
            progress: function (a) { },
            cancel: function () { },
            error: function (a) {
                $("#err").text("Error: " + a + "\n");
                $("#err").append("fnm: " + scoreFnm$$module$synpdf + ", len: " + r.length + "\n")
            }
        })) : "save" == $(this).attr("id") ?
            (l = document.createElement("a"), l.href = r, l.download = scoreFnm$$module$synpdf + ".js", l.text = "Save synchronization data", $("#saveDiv").append(l), l.click()) : ($("#saveDlg pre").html(l), $("#saveDlg").css("display", "block"))
    }
}

function resetTiming$$module$synpdf() {
    $(this).blur(); - 1 != lastSynced$$module$synpdf && (lastSynced$$module$synpdf = detix$$module$synpdf - 1, msc_wz$$module$synpdf.startSync())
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
                MetricStore.setMetricData(b);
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
        if (metric_arr$$module$synpdf) {
            deMetriek$$module$synpdf = metric_arr$$module$synpdf;
            schaalMetriek$$module$synpdf();
            // The first advanced-mode render must use the restored geometry,
            // just as page navigation does, rather than replace it with a scan.
            pageNumChanged$$module$synpdf = 1;
        }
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
        0 != d && a && (a.cxs.forEach(function (a) {
            ['cs', 'csl', 'csr', 'restSplitXs', 'tacetXs'].forEach(function (key) {
                if (Array.isArray(a[key])) a[key] = a[key].map(function (value) { return value * b; });
            });
            a.xs.x1 *= b;
            a.xs.x2 *= b
        }), a.bxs.forEach(function (a) {
            a.forEach(function (c, d) {
                return a[d] = c * b
            })
        }), Array.isArray(a.reviewSignals) && a.reviewSignals.forEach(function (sig) {
            if (!sig || typeof sig !== 'object') return;
            if (typeof sig.sp === 'number') sig.sp = Math.round(sig.sp * b * 100) / 100;
            ['acc', 'rej', 'nms', 'possibleBars'].forEach(function (key) {
                if (!Array.isArray(sig[key])) return;
                sig[key].forEach(function (item) {
                    if (!item || typeof item !== 'object') return;
                    if (typeof item.x === 'number') item.x = Math.round(item.x * b * 10) / 10;
                    if (typeof item.wx === 'number') item.wx = Math.round(item.wx * b * 10) / 10;
                });
            });
            ['mmr', 'possibleRests'].forEach(function (key) {
                if (!Array.isArray(sig[key])) return;
                sig[key].forEach(function (item) {
                    if (!item || typeof item !== 'object') return;
                    if (typeof item.x0 === 'number') item.x0 = Math.round(item.x0 * b * 10) / 10;
                    if (typeof item.x1 === 'number') item.x1 = Math.round(item.x1 * b * 10) / 10;
                });
            });
        }))
    })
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
    $(".mexp").toggle(!!opt$$module$synpdf.advncd);
    $(".mnrm").toggle(!opt$$module$synpdf.advncd);
    $("#snclbl").toggle(!opt$$module$synpdf.advncd);
    toggleBtns$$module$synpdf();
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
            case "btns":
                toggleBtns$$module$synpdf();
                break;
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
                // Single-staff mode changes detection behavior only.
                resizePdfSyn$$module$synpdf();
                break;
            case "advncd":
                if (!msc_wz$$module$synpdf) break;
                $(".mexp").toggle(opt$$module$synpdf[b]);
                $(".mnrm").toggle(!opt$$module$synpdf[b]);
                $("#snclbl").toggle(!opt$$module$synpdf[b]);
                if (!opt$$module$synpdf.advncd) {
                    try {
                        if (typeof QisActive !== "undefined" && QisActive) { toggleQActivity(); }
                        if (typeof NisActive !== "undefined" && NisActive) { toggleNActivity(); }
                        if (typeof SisActive !== "undefined" && SisActive) { toggleSActivity(); }
                        if (typeof YisActive !== "undefined" && YisActive) { toggleYActivity(); }
                        if (typeof GeometryModeActive !== "undefined" && GeometryModeActive) { toggleGeometryModeActivity(); }
                        if (typeof WisActive !== "undefined" && WisActive) { toggleWActivity(); }
                    } catch (e) { /* edit-mode-tools may not be loaded yet; ignore */ }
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
            case "dx":
                resizePdfSyn$$module$synpdf();
                break;
            case "mtdrmpl":
                opt$$module$synpdf.mtdrmpl = Number(opt$$module$synpdf.mtdrmpl);
                if (typeof applyCurrentPageBarlineThreshold === "function") {
                    applyCurrentPageBarlineThreshold();
                    updateBarlineThresholdControl();
                } else resizePdfSyn$$module$synpdf();
                break;
            case "fscr":
                setFullscreen$$module$synpdf();
                break;
            case "fixwd":
                opt$$module$synpdf.fixwd = Number(opt$$module$synpdf.fixwd);
                opt$$module$synpdf.manualPageWidth = true;
                pageNumChanged$$module$synpdf = 1;
                updatePdfWidthLabel$$module$synpdf();
                resizePdfSyn$$module$synpdf()
        }
    }
}

function toggleBtns$$module$synpdf() {
    $("#medbts").css("display", opt$$module$synpdf.btns ? "inline" : "none");
    $("#err").css("display", opt$$module$synpdf.btns ? "block" : "none");
    document.getElementById("btns").checked = !!opt$$module$synpdf.btns;
    setNotationHeight$$module$synpdf()
}

function hideSpeedChk$$module$synpdf() {
    var a = $("#spdctl").prop("checked");
    $("#spdlbl").css("display", a ? "block" : "none");
    $("#rollijn").toggleClass("dashed", !opt$$module$synpdf.nodash)
}


function syncChk$$module$synpdf() {
    // Check if the synchronization module is available
    if (msc_wz$$module$synpdf) {
        // Toggle visibility of elements based on the sync box state
        $("#sync_out, .reptkn").toggle(!!opt$$module$synpdf.synbox);
        $("#lm").toggle(!opt$$module$synpdf.synbox);

        // Toggle advanced or normal measure display based on settings
        if (opt$$module$synpdf.advncd) {
            $(".mexp").toggle(!opt$$module$synpdf.synbox);
        } else {
            $(".mnrm").toggle(!opt$$module$synpdf.synbox);
        }

        // Determine action based on the sync box state
        if (opt$$module$synpdf.synbox) {
            // If sync is enabled:
            // 1. Show synchronization information
            // 2. Start the synchronization process
            msc_wz$$module$synpdf.showSyncInfo();
            msc_wz$$module$synpdf.startSync();
        } else {
            //If sync is disabled...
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
    bodyWidth$$module$synpdf = $("body").prop("clientWidth");
    clearTimeout(resizeTimer$$module$synpdf);
    // Analysis width is explicit. Browser zoom and viewport changes only
    // reflow the view; rescanning here replaces CNN results and manual edits.
    msc_wz$$module$synpdf && msc_wz$$module$synpdf.setTmargin();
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
    $("#l6").attr("title", "Detection image width in pixels. View zoom changes the visible size independently.");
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
    $("#menu").toggle(!1);

    doReadPdf$$module$synpdf && (resizePdfSyn$$module$synpdf(), doReadPdf$$module$synpdf = 0)
}

function hideMenuHelp$$module$synpdf(a) {
    var b = "none" != $("#menu").css("display") || $("#help").hasClass("showhlp");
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
    hasSmooth$$module$synpdf = CSS.supports("scroll-behavior", "smooth");
    bodyWidth$$module$synpdf = $("body").prop("clientWidth");
    msc_preload$$module$synpdf() || resetIntf$$module$synpdf(!0);
    $("body").keydown(keyDown$$module$synpdf);
    $("#buttons, #sync").keydown(function (a) {
        " " == a.key && a.stopPropagation()
    });
    var a = '<a href="http://wim.vree.org/js2/" target="_blank">synpdf</a> (version: ' + msc_VERSION$$module$synpdf + ")</br>\u00a9Willem Vree";
    $("#help").prepend('<div style="position: absolute; right: 5px;">' + a + "</div>");
    $("#closehelp").click(function () {
        $("#help").toggleClass("showhlp", 0)
    });
    $("#helpm").click(function () {
        $("#help").toggleClass("showhlp")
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
    $("#yubuse").change(medbtnSwitch$$module$synpdf);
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
    $("#mbar").click(function (a) {
        "none" == $("#menu").css("display") ? (doReadPdf$$module$synpdf = 0, $("#menu").toggle(!0)) : hideMenu$$module$synpdf()
    });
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
        if (a.origin !== window.location.origin) return;
        if (typeof a.data !== "string") return;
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

// W mode samples across the full width, but findBarLines only looks two
// staff spaces above and below the selection. Snapping can shift it 3 px
// and grow its height (including the lower margin) by 10%.
function readStaffStrip(canvas, y1, y2, snap) {
    if (!canvas || !canvas.width || !canvas.height) return null;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const height = Math.abs(y2 - y1);
    const snapMargin = snap ? 3 + Math.ceil(0.1 * (height + height / 2)) : 0;
    const padding = Math.ceil(height / 2) + snapMargin + 2; // rounding and adjacent pixels
    const top = Math.max(0, Math.floor(Math.min(y1, y2)) - padding);
    const bottom = Math.min(canvas.height, Math.ceil(Math.max(y1, y2)) + padding);
    if (bottom <= top) return null;
    return {
        top, width: canvas.width, stride: canvas.width * 4,
        pixelData: ctx.getImageData(0, top, canvas.width, bottom - top).data
    };
}

// Keep staff coordinates in page space and translate only pixel lookups.
window.detectBarlinesInRect = function (y1, y2, x1, x2, snap) {
    const d = readStaffStrip(document.querySelector("#notation canvas"), y1, y2, snap);
    if (!d) return [];
    var pixelData = d.pixelData;
    var b = d.stride; // stride
    var spatium = (y2 - y1) / 4;

    // Create interpolated 5 lines
    var cs = [];
    for (var i = 0; i < 5; i++) cs.push(y1 + i * spatium);

    // --- SNAP TO LINES (Only when shift-click) ---
    var bestConfig = cs.slice();

    if (snap) {
        // Helper to score a configuration
        function getScore(lines) {
            var score = 0;
            var count = 0;
            var width = d.width;
            var stride = d.stride;
            // Sample 20 points across the width to be fast
            var step = Math.max(1, Math.floor(width / 20));
            for (var x = step; x < width; x += step) {
                var colOffset = x * 4;
                for (var i = 0; i < lines.length; i++) {
                    var y = Math.round(lines[i]) - d.top;
                    if (y < 0 || y >= pixelData.length / stride) continue;

                    // Check 3 vertical pixels for max blackness (robustness)
                    var maxBlack = 0;
                    for (var dy = -1; dy <= 1; dy++) {
                        var idx = (y + dy) * stride + colOffset;
                        if (idx < 0 || idx >= pixelData.length - 4) continue;
                        // Invert: 255 is white, 0 is black. We want high score for BLACK.
                        // So score = 255 - brightness
                        var val = 255 - (pixelData[idx] + pixelData[idx + 1] + pixelData[idx + 2]) / 3;
                        if (val > maxBlack) maxBlack = val;
                    }
                    score += maxBlack;
                    count++;
                }
            }
            return count > 0 ? score / count : 0;
        }

        var bestScore = getScore(cs);

        // 1. Shift vertical position (+/- 3px)
        for (var offset = -3; offset <= 3; offset++) {
            if (offset === 0) continue;
            var shifted = cs.map(function (y) { return y + offset; });
            var s = getScore(shifted);
            if (s > bestScore) {
                bestScore = s;
                bestConfig = shifted;
            }
        }

        // 2. Adjust spatium slightly (+/- 10%)
        var currentSpatium = (bestConfig[4] - bestConfig[0]) / 4;
        var startY = bestConfig[0];
        for (var adj = -0.1; adj <= 0.1; adj += 0.05) {
            if (Math.abs(adj) < 0.01) continue;
            var newSpatium = currentSpatium * (1 + adj);
            var adjusted = [];
            for (var k = 0; k < 5; k++) adjusted.push(startY + k * newSpatium);
            var s = getScore(adjusted);
            if (s > bestScore) {
                bestScore = s;
                bestConfig = adjusted;
            }
        }

        console.log("Snapping optimization applied: shifted from", cs[0], "to", bestConfig[0]);
    }

    // Update system to use optimized lines
    var sys = {
        cs: bestConfig.map(y => y - d.top),
        xs: { x1: x1, x2: x2 }
    };

    // Update spatium for detection
    spatium = (bestConfig[4] - bestConfig[0]) / 4;

    // Calculate whiteness threshold for this system (logic from countVsys)
    var n = Math.round(sys.cs[0]);
    var l = Math.round(sys.cs[4]);
    var h = [];
    var c = pixelData;

    // Sample vertical columns to find max whiteness
    // Only sample within the user-selected X range to avoid margin artifacts!
    var startX = Math.max(0, Math.floor(x1)) * 4;
    var endX = Math.min(d.width, Math.ceil(x2)) * 4;

    for (var dx = startX; dx < endX; dx += 4) {
        var k = 0;
        // Sum pixel values in column between top and bottom lines
        for (var e = n * b + dx; e < l * b + dx; e += b) {
            k += c[e] + c[e + 1] + c[e + 2];
        }
        h.push(k / (3 * (l - n)));
    }

    var maxWit = 0;
    for (var i = 0; i < h.length; ++i) if (h[i] > maxWit) maxWit = h[i];

    // Temporarily hijack witArr[0] for findBarLines
    // Note: This is safe because JS is single-threaded and we restore it immediately (or don't care if it's transient)
    // But to be safe vs async rendering, we should be careful. 
    // Since this is triggered by user click, rendering is likely done.

    var oldWit0 = witArr$$module$synpdf[0];
    witArr$$module$synpdf[0] = maxWit * opt$$module$synpdf.zwgrens;

    // Override global spatium with local spatium for this system
    var oldSpatium = spatium$$module$synpdf;
    spatium$$module$synpdf = spatium;

    // Call finding logic
    var barlines = findBarLines$$module$synpdf([sys], b, pixelData);

    // Restore globals
    if (oldWit0 !== undefined) witArr$$module$synpdf[0] = oldWit0;
    spatium$$module$synpdf = oldSpatium;

    // Return barlines AND new coordinates
    // We return an object if we can, but the tool expects array? 
    // Let's return a special object that the tool can parse.
    return {
        barlines: barlines[0] || [],
        cs: bestConfig
    };
};
