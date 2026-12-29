const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const jumps = require('../js/part-jumps.js');
const source = fs.readFileSync(require('node:path').join(__dirname,'../admin-live-edit.js'),'utf8');
const copy = value => JSON.parse(JSON.stringify(value));

function setup(scale = 1, initialHelper = jumps) {
    const nodes = new Map(), listeners = {}, docListenerList = new Map(), requests = [], alerts = [];
    let clock = 0, refreshes = 0, movementSidebarRefreshes = 0;
    function element() {
        return { style:{}, children:[], listeners:{}, dataset:{},
            addEventListener(type,callback) {
                this.listeners[type] = callback;
                (this._allListeners ||= new Map()).set(type, [...(this._allListeners.get(type) || []), callback]);
            },
            dispatch(type, event = {}) {
                for (const fn of this._allListeners?.get(type) || []) fn(event);
            },
            appendChild(child) { this.children.push(child); child.parent = this; if (child.id) nodes.set(child.id,child); return child; },
            contains(target) { return target === this || this.children.some(c => c.contains?.(target)); },
            remove() {
                if (this.parent) this.parent.children = this.parent.children.filter(child=>child!==this);
                if (this.id && nodes.get(this.id) === this) nodes.delete(this.id);
            }
        };
    }
    const notation = element(), scroller = element(), body = element();
    nodes.set('notation',notation); nodes.set('notation-scroll',scroller);
    const metrics = [1000, ...Array.from({length:2},()=>({cxs:[{cs:[100,140],xs:{x1:0,x2:1000}}],bxs:[[0,200,400,600,800,1000]]}))];
    const canvases = [1,2].map(page=>({id:'canvas'+page,tagName:'CANVAS',offsetLeft:(page-1)*1050*scale,offsetTop:0,
        getBoundingClientRect:()=>({left:(page-1)*1050*scale,top:20,width:1000*scale,height:1000*scale})}));
    canvases.forEach(canvas=>nodes.set(canvas.id,canvas));
    const timeline = Array.from({length:17},(_,mix)=>({mix,t:mix*2}));
    const context = vm.createContext({
        console:{log(){},warn(){},error(){}}, Date:class extends Date {static now(){return clock;}},
        MutationObserver:class {constructor(cb){this.cb=cb;listeners.mutate=cb;} observe(){}},
        requestAnimationFrame:cb=>cb(),
        addEventListener:(type,cb)=>{listeners['win:'+type]=cb;},
        innerWidth: 1200, innerHeight: 800,
        document:{body,createElement:element,getElementById:id=>nodes.get(id),
            addEventListener:(type,callback)=>{
                listeners[type]=callback;
                if (!docListenerList.has(type)) docListenerList.set(type, []);
                docListenerList.get(type).push(callback);
            },
            removeEventListener:(type,callback)=>{
                const arr = docListenerList.get(type);
                if (arr) docListenerList.set(type, arr.filter(fn => fn !== callback));
            },
            dispatchEvent(){}
        },
        deMetriek$$module$synpdf:metrics, metric_arr$$module$synpdf:metrics, SynpdfPartJumps:initialHelper,
        currentMetricArrGlobal:837, deTijden$$module$synpdf:timeline,
        refreshMetricGeometry$$module$synpdf:()=>{ refreshes++; },
        refreshMovementsSidebar:()=>{ movementSidebarRefreshes++; },
        confirm:()=>true, alert:message=>alerts.push(message),
        FormData:class {constructor(){this.fields={};}append(key,value){this.fields[key]=value;}},
        fetch:async(url,options)=>{ requests.push({url,fields:options.body.fields});return{ok:true,text:async()=>JSON.stringify({success:true})}; }
    });
    context.window = context;
    vm.runInContext(source,context);
    const event = (type,page,x,y,extra={})=>{
        const canvas=canvases[page-1],rect=canvas.getBoundingClientRect(),point={clientX:rect.left+x*scale,clientY:rect.top+y*scale};
        return {type,target:canvas,button:0,...point,preventDefault(){},stopPropagation(){},stopImmediatePropagation(){},...extra};
    };
    function dispatchDoc(type, ev) {
        for (const fn of [...(docListenerList.get(type) || [])]) fn(ev);
    }
    function down(page,x,y,touch=false,extra={}) {
        const e=event(touch?'touchstart':'mousedown',page,x,y,extra);
        if(touch)e.touches=[{clientX:e.clientX,clientY:e.clientY}];
        dispatchDoc(e.type, e);
        notation.listeners[e.type](e);
    }
    function up(page,x,y,duration=50,touch=false) {
        clock+=duration;
        const e=event(touch?'touchend':'mouseup',page,x,y);
        if(touch)e.changedTouches=[{clientX:e.clientX,clientY:e.clientY}];
        dispatchDoc(e.type, e);
    }
    function press(page,x,y,duration=600,touch=false) {down(page,x,y,touch);up(page,x,y,duration,touch);}
    function clickToken(token) {
        const e = { type:'mousedown', target:token, button:0, clientX:200, clientY:150, preventDefault(){}, stopPropagation(){}, stopImmediatePropagation(){} };
        dispatchDoc('mousedown', e);
        notation.listeners.mousedown(e);
    }
    function editor() {
        const el = nodes.get('mw-movement-editor');
        if (!el) return null;
        const walk = node => [node, ...(node.children || []).flatMap(walk)];
        const all = walk(el);
        return {
            el,
            input: all.find(n => n.className === 'mw-movement-name-input'),
            saveBtn: all.find(n => n.dataset?.movementAction === 'save'),
            removeBtn: all.find(n => n.dataset?.movementAction === 'remove'),
            cancelBtn: all.find(n => n.dataset?.movementAction === 'cancel')
        };
    }
    function key(key,extra={}) {dispatchDoc('keydown', {key,target:{tagName:'BODY'},preventDefault(){},...extra});}
    if (listeners.keydown) key('q');
    return {context,metrics,listeners,notation,requests,alerts,down,up,press,clickToken,editor,key,
        tokens:()=>scroller.children.filter(node=>node.className==='live-edit-repeat-token'),
        status:()=>nodes.get('live-edit-jump-status').textContent,
        refreshes:()=>refreshes,
        movementSidebarRefreshes:()=>movementSidebarRefreshes,
        save:async()=>{nodes.get('live-edit-save-btn').listeners.click();for(let i=0;i<30;i++)await Promise.resolve();}
    };
}

for(const scale of [1,1.5]) test(`long clicks create backward jumps across pages at scale ${scale} and save them`,async()=>{
    const h=setup(scale),before=copy(h.metrics),timeline=h.context.deTijden$$module$synpdf;
    h.down(2,500,120);
    assert.deepEqual(copy(h.metrics),before,'pressing must not change barlines');
    h.up(2,500,120,600);
    assert.match(h.status(),/Jump_1.*Repeat_1/);
    assert.deepEqual(h.tokens().map(node=>node.textContent),['Jump_1']);
    h.press(1,500,120);
    assert.deepEqual(copy(h.metrics[1].partJumps.jumps),[{jmp:7,dst:2}]);
    assert.deepEqual(h.metrics[1].bxs,before[1].bxs);
    assert.deepEqual(h.metrics[2].bxs,before[2].bxs);
    assert.deepEqual(h.tokens().map(node=>node.textContent),['Jump_1','Repeat_1']);
    assert.match(h.status(),/10 printed \+ 6 repeated = 16/);
    assert.equal(h.context.deTijden$$module$synpdf,timeline);
    await h.save();
    assert.deepEqual(JSON.parse(h.requests[0].fields.metric_arr_data)[1].partJumps.jumps,[{jmp:7,dst:2}]);
});

test('long clicking the same measure twice creates a single-measure repeat and stacks its labels',async()=>{
    const h=setup(),before=copy(h.metrics);
    h.press(2,500,120);
    h.press(2,500,120);
    assert.deepEqual(copy(h.metrics[1].partJumps.jumps),[{jmp:7,dst:7}]);
    assert.deepEqual(h.metrics[2].bxs,before[2].bxs);
    assert.match(h.status(),/10 printed \+ 1 repeated = 11/);
    const tokens=h.tokens();
    assert.deepEqual(tokens.map(node=>node.textContent),['Jump_1','Repeat_1']);
    assert.notEqual(tokens[0].style.top,tokens[1].style.top);
    await h.save();
    assert.deepEqual(JSON.parse(h.requests[0].fields.metric_arr_data)[1].partJumps.jumps,[{jmp:7,dst:7}]);
});

test('G removes pending and completed pairs; an incomplete Jump cannot be saved',async()=>{
    const h=setup();
    h.press(2,500,120);
    await h.save(); assert.equal(h.requests.length,0); assert.match(h.alerts[0],/pending Jump/);
    h.key('g'); assert.equal(h.tokens().length,0); assert.equal(h.metrics[1].partJumps,undefined);
    h.press(2,500,120); h.press(1,500,120);
    h.key('g',{target:{tagName:'INPUT'}});assert.equal(h.tokens().length,2);
    h.key('g',{target:{tagName:'SELECT'}});assert.equal(h.tokens().length,2);
    h.key('g',{ctrlKey:true});assert.equal(h.tokens().length,2);
    h.key('g',{repeat:true});assert.equal(h.tokens().length,2);
    h.key('g');assert.equal(h.metrics[1].partJumps,undefined);assert.equal(h.tokens().length,0);
});

test('touch long presses support forward jumps, reject unreachable jumps, and G allows a retry',()=>{
    const h=setup();
    h.press(1,100,120,600,true); h.press(2,500,120,600,true);
    assert.deepEqual(copy(h.metrics[1].partJumps.jumps),[{jmp:0,dst:7}]);
    assert.deepEqual(h.tokens().map(node=>node.textContent),['Jump_1','To_1']);
    assert.match(h.status(),/10 printed - 6 skipped = 4/);
    // Measure 2 was skipped by 0 -> 7, so marking a Jump_2 on measure 2 is rejected atomically.
    h.press(1,500,120,600,true); h.press(1,100,120,600,true);
    assert.match(h.status(),/Jump_2 is never reached/);
    assert.deepEqual(copy(h.metrics[1].partJumps.jumps),[{jmp:0,dst:7}]);
    // G clears the pending/failed Jump_2, then clears Jump_1, letting us add a backward jump.
    h.key('g'); h.key('g');
    assert.equal(h.metrics[1].partJumps,undefined);
    h.press(2,500,120,600,true);h.press(1,500,120,600,true);
    assert.deepEqual(copy(h.metrics[1].partJumps.jumps),[{jmp:7,dst:2}]);
});

test('Da Capo al Fine (backward + forward jump) renders Repeat_1 and To_2 and saves version 2',async()=>{
    const h=setup();
    // Minuet (0..2), Trio (3..6), Finale (7..9)
    h.press(2,300,120); h.press(1,100,120); // Jump_1: m.6 -> m.0
    h.press(1,500,120); h.press(2,500,120); // Jump_2: m.2 -> m.7
    assert.deepEqual(copy(h.metrics[1].partJumps.jumps),[{jmp:6,dst:0},{jmp:2,dst:7}]);
    assert.equal(h.metrics[1].partJumps.version,2);
    assert.deepEqual(h.tokens().map(node=>node.textContent),['Jump_1','Repeat_1','Jump_2','To_2']);
    assert.match(h.status(),/10 printed \+ 3 repeated = 13/);
    await h.save();
    const saved=JSON.parse(h.requests[0].fields.metric_arr_data)[1].partJumps;
    assert.equal(saved.version,2);
    assert.deepEqual(saved.jumps,[{jmp:6,dst:0},{jmp:2,dst:7}]);
});

test('Alt-click on a jump measure in Live Edit joins and unjoins partial measures across the jump',async()=>{
    const h=setup();
    // Long-click Jump_1: m.6 (page 2, [200,400]) -> m.0 (page 1, [0,200])
    h.press(2,300,120); h.press(1,100,120);
    assert.deepEqual(copy(h.metrics[1].partJumps.jumps),[{jmp:6,dst:0}]);
    // Alt-click right on m.0 (where the cursor already is!) to join m.6 + m.0.
    h.down(1,100,120,false,{altKey:true});
    assert.deepEqual(copy(h.metrics[1].partJumps.jumps),[{jmp:6,dst:0,join:true}]);
    assert.deepEqual(h.tokens().map(node=>node.textContent),['Jump_1 (join)','Repeat_1 (join)']);
    assert.match(h.status(),/\(1 joined\) · 10 printed \+ 6 repeated = 16/);
    await h.save();
    assert.deepEqual(JSON.parse(h.requests[0].fields.metric_arr_data)[1].partJumps.jumps,[{jmp:6,dst:0,join:true}]);
    // Alt-click on m.6 unjoins it back to a normal repeat.
    h.down(2,300,120,false,{altKey:true});
    assert.deepEqual(copy(h.metrics[1].partJumps.jumps),[{jmp:6,dst:0}]);
    assert.deepEqual(h.tokens().map(node=>node.textContent),['Jump_1','Repeat_1']);
    // If the container clears its children while live edit stays active, MutationObserver redraws even with the same signature.
    h.tokens().forEach(node => node.remove());
    assert.equal(h.tokens().length, 0);
    h.listeners.mutate();
    assert.deepEqual(h.tokens().map(node=>node.textContent),['Jump_1','Repeat_1']);
});

test('short clicks edit barlines on release while drags, scrolls and part switches cancel gestures',()=>{
    const h=setup(),before=copy(h.metrics);
    h.down(1,400,120);assert.deepEqual(copy(h.metrics),before);
    h.up(1,400,120,50);assert.deepEqual(copy(h.metrics[1].bxs[0]),[0,200,600,800,1000]);
    const after=copy(h.metrics);
    h.down(2,400,120);h.up(2,500,120,600);assert.deepEqual(copy(h.metrics),after);
    h.down(2,400,120);h.listeners.scroll();h.up(2,400,120,600);assert.deepEqual(copy(h.metrics),after);
    h.down(2,400,120);h.context.currentMetricArrGlobal=838;h.up(2,400,120,600);assert.deepEqual(copy(h.metrics),after);
});

test('E saves explicit additions and removals while Q edits and rest splits stay out of the log', async () => {
    const h = setup(1.5);
    h.metrics[2].cxs[0].restSplitXs = [600];
    h.key('e');
    h.press(2, 402, 120, 50);
    h.press(2, 500, 120, 50);
    h.press(2, 600, 120, 50);
    h.key('q');
    h.press(2, 700, 120, 50);
    await h.save();
    assert.deepEqual(JSON.parse(h.requests[0].fields.cnn_corrections), [
        { page: 2, x: 400, y: 120, label: 0 },
        { page: 2, x: 500, y: 120, label: 1 }
    ]);
    assert.deepEqual(JSON.parse(h.requests[0].fields.metric_arr_data)[2].bxs[0], [0, 200, 500, 700, 800, 1000]);
    await h.save();
    assert.equal(h.requests[1].fields.cnn_corrections, undefined);
});

test('E retains corrections for a failed save and keeps them tied to the edited part', async () => {
    const h = setup();
    h.key('e');
    h.press(2, 400, 120, 50);
    const save = h.context.fetch;
    h.context.fetch = async () => ({ ok: false, status: 500, text: async () => '{"message":"Failed to publish"}' });
    await h.save();
    assert.match(h.alerts[0], /Failed to publish/);
    h.context.fetch = save;
    h.context.currentMetricArrGlobal = 838;
    await h.save();
    assert.equal(h.requests[0].fields.cnn_corrections, undefined);
    h.context.currentMetricArrGlobal = 837;
    await h.save();
    assert.equal(JSON.parse(h.requests[1].fields.cnn_corrections)[0].x, 400);
});

test('corrupted old marks do not block adding and saving new jumps in live mode',async()=>{
    const h=setup();
    h.metrics[1].partJumps={version:.9,jumps:[{jmp:6.3,dst:1.8}]};
    h.press(2,500,120);h.press(1,500,120);
    assert.equal(jumps.inspect(h.metrics).added,6);
    assert.deepEqual(h.alerts,[]);
    await h.save();
    assert.deepEqual(h.requests[0].fields.metric_arr_id,837);
    assert.deepEqual(JSON.parse(h.requests[0].fields.metric_arr_data)[1].partJumps.jumps,[{jmp:7,dst:2}]);
});

test('an already-open viewer with the previous helper can also replace invalid marks',()=>{
    const h=setup();
    h.context.SynpdfPartJumps={...jumps,forEditing:undefined};
    h.metrics[1].partJumps={version:.9,jumps:[{jmp:6.3,dst:1.8}]};
    h.press(2,500,120);h.press(1,500,120);
    assert.equal(jumps.inspect(h.metrics).added,6);
    assert.deepEqual(h.alerts,[]);
});

test('Alt-click in Live Edit links the final barline across a page break and can undo it', async () => {
    const h = setup(1.5);
    const alt = { altKey: true };
    h.down(1, 800, 120, false, alt);
    h.down(2, 1000, 120, false, alt);
    assert.equal(h.refreshes(), 0);
    h.down(1, 1000, 120, false, alt);
    assert.equal(h.metrics[1].bxs[0].at(-1), -1000);
    assert.equal(h.metrics[2].bxs[0][0], -0.1);
    assert.equal(jumps.layout(h.metrics).measures.length, 9);
    await h.save();
    const saved = JSON.parse(h.requests[0].fields.metric_arr_data);
    assert.equal(saved[2].bxs[0][0], -0.1);
    h.down(1, 1000, 120, false, alt);
    assert.equal(h.metrics[1].bxs[0].at(-1), 1000);
    assert.equal(h.metrics[2].bxs[0][0], 0);
    assert.equal(jumps.layout(h.metrics).measures.length, 10);
});

test('capital M marks movements in creation order, supports naming and removal without touching the timeline', async () => {
    const h = setup(1.5), timeline = copy(h.context.deTijden$$module$synpdf);
    h.key('M', {shiftKey:true});
    h.key('M', {shiftKey:true,repeat:true});
    // Mark page 2 (m.7) first and name it "II. Andante"
    h.press(2,500,120,50);
    let ed = h.editor();
    assert.ok(ed);
    ed.input.value = 'II. Andante';
    ed.saveBtn.dispatch('click');
    // Mark page 1 (m.0) second and name it "III. Scherzo" via Enter
    h.press(1,100,120,50,true);
    ed = h.editor();
    ed.input.value = 'III. Scherzo';
    ed.el.dispatch('keydown', { key: 'Enter', preventDefault(){}, stopPropagation(){} });
    assert.deepEqual(copy(h.metrics[1].partJumps.movementStarts),[0,7]);
    assert.deepEqual(copy(h.metrics[1].partJumps.movements),[
        { start: 7, name: 'II. Andante' },
        { start: 0, name: 'III. Scherzo' }
    ]);
    assert.deepEqual(h.tokens().map(t=>t.textContent),['M1: II. Andante','M2: III. Scherzo']);
    assert.ok(h.movementSidebarRefreshes() >= 2);
    // Lowercase m does not exit M mode; clicking existing measure m.0 opens editor to remove it
    h.key('m');
    h.press(1,100,120,50);
    ed = h.editor();
    assert.equal(ed.input.value, 'III. Scherzo');
    ed.removeBtn.dispatch('click');
    assert.deepEqual(copy(h.metrics[1].partJumps.movementStarts),[7]);
    assert.deepEqual(copy(h.metrics[1].partJumps.movements),[{ start: 7, name: 'II. Andante' }]);
    assert.deepEqual(copy(h.context.deTijden$$module$synpdf),timeline);
    assert.equal(h.refreshes(),0);
    await h.save();
    assert.deepEqual(JSON.parse(h.requests[0].fields.metric_arr_data)[1].partJumps.movementStarts,[7]);
    assert.deepEqual(JSON.parse(h.requests[0].fields.metric_arr_data)[1].partJumps.movements,[{ start: 7, name: 'II. Andante' }]);
});

test('clicking a previously-created unnamed M label in Live Edit (even in Q mode) lets you name it and commits on save', async () => {
    const h = setup(1);
    const shape = jumps.layout(h.metrics).shape;
    h.metrics[1].partJumps = { version: 2, shape, jumps: [], movementStarts: [0, 7] };
    // Redraw in Q mode (already active from setup)
    h.listeners.mutate();
    const tokens = h.tokens();
    assert.deepEqual(tokens.map(t => t.textContent), ['M1', 'M2']);
    // Click M1 badge directly while still in Q mode
    h.clickToken(tokens[0]);
    const ed = h.editor();
    assert.ok(ed);
    assert.equal(ed.input.value, '');
    ed.input.value = 'I. Allegro';
    // Typing in editor and clicking Save Changes directly commits the name before POSTing!
    await h.save();
    const saved = JSON.parse(h.requests[0].fields.metric_arr_data)[1].partJumps;
    assert.deepEqual(saved.movements, [{ start: 0, name: 'I. Allegro' }, { start: 7 }]);
    assert.deepEqual(h.tokens().map(t => t.textContent), ['M1: I. Allegro', 'M2']);
});

test('an older open player upgrades the helper before binding Live Edit controls', async () => {
    const h=setup(1,{...jumps,setMovement:undefined,openMovementEditor:undefined});
    const loader=h.context.document.body.children.at(-1);
    assert.match(loader.src,/^\/js\/part-jumps\.js\?v=12-live-/);
    assert.equal(h.listeners.keydown,undefined);
    h.context.SynpdfPartJumps=jumps;
    loader.onload();
    h.key('M',{shiftKey:true});
    h.press(2,500,120,50);
    assert.deepEqual(h.tokens().map(t=>t.textContent),['M1']);
    await h.save();
    assert.deepEqual(JSON.parse(h.requests[0].fields.metric_arr_data)[1].partJumps.movementStarts,[7]);
});

test('a failed helper upgrade leaves no half-initialized click handlers or retry loop', () => {
    const h=setup(1,null);
    const loader=h.context.document.body.children.at(-1);
    loader.onload();
    assert.match(h.alerts[0],/Open Live Edit again/);
    assert.equal(h.context.document.body.children.length,1);
    assert.equal(h.listeners.keydown,undefined);
});
