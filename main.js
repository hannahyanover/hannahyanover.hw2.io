document.addEventListener("DOMContentLoaded", function(event) {

const audioCtx = new (window.AudioContext || window.webkitAudioContext)();

const waveformSelect = document.getElementById("waveform");
const synthModeSelect = document.getElementById("synthMode");
const NYQUIST = audioCtx.sampleRate / 2;
const SAFE_STOP_TIME = 0.01;



const globalGain = audioCtx.createGain();
globalGain.gain.setValueAtTime(0.8, audioCtx.currentTime);


const limiter = audioCtx.createDynamicsCompressor();
limiter.threshold.value = -0.3;
limiter.knee.value = 0;
limiter.ratio.value = 20;
limiter.attack.value = 0.001;
limiter.release.value = 0.05;


globalGain.connect(limiter);
limiter.connect(audioCtx.destination);


document.querySelectorAll("input, select").forEach(el => {
    el.addEventListener("input", refreshActiveNotes);
});


/* ============================
    FREQUENCY MAP
============================ */

const keyboardFrequencyMap = {
'90': 261.63,'83': 277.18,'88': 293.66,'68': 311.13,'67': 329.63,
'86': 349.23,'71': 369.99,'66': 392.00,'72': 415.30,'78': 440.00,
'74': 466.16,'77': 493.88,'81': 523.25,'50': 554.37,'87': 587.33,
'51': 622.25,'69': 659.25,'82': 698.46,'53': 739.99,'84': 783.99,
'54': 830.61,'89': 880.00,'55': 932.33,'85': 987.77
};


/* ============================
    UI HELPERS
============================ */

function highlightKey(key, active) {
    const keyDiv = document.querySelector(`.key[data-key='${key}']`);
    if(keyDiv) keyDiv.classList.toggle("active", active);
}

/* ============================
    ACTIVE NOTES STORE
============================ */

const activeNotes = {};

/* ============================
    GAIN REBALANCE
============================ */

function rebalanceGains() {
    const env = getEnvelopeParams();

    const numNotes = Object.keys(activeNotes).length;
    if (!numNotes) return;

    const perNoteGain = 1 / numNotes;

    Object.values(activeNotes).forEach(({ gainNode }) => {
        gainNode.gain.setTargetAtTime(
            perNoteGain * env.sustain,
            audioCtx.currentTime,
            0.01
        );
    });
}

/* ============================
    ENVELOPE
============================ */

function getEnvelopeParams() {
    return {
        attack: parseFloat(document.getElementById("attack").value),
        decay: parseFloat(document.getElementById("decay").value),
        sustain: parseFloat(document.getElementById("sustain").value),
        release: parseFloat(document.getElementById("release").value)
    };
}


function createEnvelope(gainNode) {

    const env = getEnvelopeParams();

    gainNode.gain.setValueAtTime(0, audioCtx.currentTime);

    gainNode.gain.exponentialRampToValueAtTime(
        1.0,
        audioCtx.currentTime + env.attack
    );

    gainNode.gain.exponentialRampToValueAtTime(
        env.sustain,
        audioCtx.currentTime + env.attack + env.decay
    );
}


/* ============================
    LFO CREATION
============================ */

function createLFO(targetParam) {

    const depth = Math.max(0.0001, parseFloat(document.getElementById("lfoDepth").value));
    const rate = Math.max(0.01, parseFloat(document.getElementById("lfoRate").value));

    const lfo = audioCtx.createOscillator();
    const lfoGain = audioCtx.createGain();

    lfo.frequency.value = rate;
    lfoGain.gain.value = depth;

    lfo.connect(lfoGain).connect(targetParam);
    lfo.start();

    return { lfo, lfoGain };
}

/* ============================
    SYNTH ENGINES
============================ */

/* ---------- ADDITIVE ---------- */

function additiveSynth(freq, gainNode) {

    const numPartials = parseInt(document.getElementById("partials").value);
    const rolloff = parseFloat(document.getElementById("rolloff").value);

    const oscillators = [];
    const lfos = [];

    for(let i = 1; i <= numPartials; i++) {

        const osc = audioCtx.createOscillator();
        const partialGain = audioCtx.createGain();

        osc.type = waveformSelect.value;
        osc.frequency.value = Math.min(freq * i, NYQUIST);


        partialGain.gain.value = Math.pow(rolloff, i - 1) / numPartials;


        if(i === 1) {
            const lfoObj = createLFO(osc.frequency);
            lfos.push(lfoObj);
        }

        osc.connect(partialGain).connect(gainNode);
        osc.start();

        oscillators.push(osc);
    }

    return { oscillators, lfos };
}


/* ---------- AM ---------- */

function amSynth(freq, gainNode) {

    const carrier = audioCtx.createOscillator();
    const modulator = audioCtx.createOscillator();

    const depthNode = audioCtx.createGain();
    const modulatedGain = audioCtx.createGain();

    const modFreq = parseFloat(document.getElementById("amFreq").value);
    const depth = parseFloat(document.getElementById("amDepth").value);

    carrier.type = waveformSelect.value;
    carrier.frequency.value = freq;

    modulator.frequency.value = modFreq;
    depthNode.gain.value = depth;
    modulatedGain.gain.value = 1 - depth;

    modulator.connect(depthNode).connect(modulatedGain.gain);
    carrier.connect(modulatedGain).connect(gainNode);

    const lfoObj = createLFO(carrier.frequency);

    carrier.start();
    modulator.start();

    return {
        oscillators: [carrier, modulator],
        lfos: [lfoObj]
    };
}

/* ---------- FM ---------- */

function fmSynth(freq, gainNode) {

    const carrier = audioCtx.createOscillator();
    const modulator = audioCtx.createOscillator();
    const modulationIndex = audioCtx.createGain();

    const modFreq = parseFloat(document.getElementById("fmFreq").value);
    const index = parseFloat(document.getElementById("fmIndex").value);

    carrier.type = waveformSelect.value;
    carrier.frequency.value = freq;

    modulator.frequency.value = modFreq;
    modulationIndex.gain.value = Math.min(index, NYQUIST - freq);


    modulator.connect(modulationIndex).connect(carrier.frequency);
    carrier.connect(gainNode);

    const lfoObj = createLFO(carrier.frequency);

    carrier.start();
    modulator.start();

    return {
        oscillators: [carrier, modulator],
        lfos: [lfoObj]
    };
}


/* ============================
    NOTE PLAYBACK
============================ */

// function refreshActiveNotes() {

//     Object.keys(activeNotes).forEach(key => {

//         // Stop old note
//         const note = activeNotes[key];

//         note.oscillators.forEach(o => o.stop());
//         note.lfos.forEach(l => l.lfo.stop());

//         delete activeNotes[key];

//         // Restart note using new params
//         playNote(key);
//     });
// }

function refreshActiveNotes() {

    const now = audioCtx.currentTime;

    Object.keys(activeNotes).forEach(key => {

        const note = activeNotes[key];

        // Ramp down safely
        note.gainNode.gain.cancelScheduledValues(now);
        note.gainNode.gain.linearRampToValueAtTime(
            0,
            now + SAFE_STOP_TIME
        );

        note.oscillators.forEach(o =>
            o.stop(now + SAFE_STOP_TIME)
        );

        note.lfos.forEach(l =>
            l.lfo.stop(now + SAFE_STOP_TIME)
        );

        delete activeNotes[key];

        // Restart with new params
        setTimeout(() => playNote(key), SAFE_STOP_TIME * 1000);
    });
}



function playNote(key) {

    const freq = keyboardFrequencyMap[key];

    const gainNode = audioCtx.createGain();
    gainNode.connect(globalGain);

    createEnvelope(gainNode);

    let synthData;
    const mode = synthModeSelect.value;

    if(mode === "additive")
        synthData = additiveSynth(freq, gainNode);

    if(mode === "am")
        synthData = amSynth(freq, gainNode);

    if(mode === "fm")
        synthData = fmSynth(freq, gainNode);

    activeNotes[key] = {
        oscillators: synthData.oscillators,
        lfos: synthData.lfos,
        gainNode
    };

    rebalanceGains();
}

/* ============================
    REAL TIME LFO UPDATES
============================ */

function updateLFOs() {

    const newRate = Math.max(0.01,
        parseFloat(document.getElementById("lfoRate").value)
    );

    const newDepth = parseFloat(
        document.getElementById("lfoDepth").value
    );

    Object.values(activeNotes).forEach(note => {

        note.lfos.forEach(lfoObj => {

            lfoObj.lfo.frequency.setValueAtTime(
                newRate,
                audioCtx.currentTime
            );

            lfoObj.lfoGain.gain.setValueAtTime(
                newDepth,
                audioCtx.currentTime
            );

        });

    });
}

document.getElementById("lfoRate")
    .addEventListener("input", updateLFOs);

document.getElementById("lfoDepth")
    .addEventListener("input", updateLFOs);
    

/* ============================
    KEY EVENTS
============================ */

window.addEventListener('keydown', keyDown);
window.addEventListener('keyup', keyUp);

function keyDown(event) {

    const key = event.which.toString();

    if (keyboardFrequencyMap[key] && !activeNotes[key]) {

        highlightKey(key, true);
        playNote(key);

        document.body.style.backgroundColor =
            `hsl(${Math.random()*360},70%,85%)`;
    }
}

function keyUp(event) {

    const key = event.which.toString();
    const release = getEnvelopeParams().release;


    if (keyboardFrequencyMap[key] && activeNotes[key]) {

        highlightKey(key, false);

        const { oscillators, lfos, gainNode } = activeNotes[key];

        gainNode.gain.cancelScheduledValues(audioCtx.currentTime);
        gainNode.gain.linearRampToValueAtTime(
            0,
            audioCtx.currentTime + release
        );

        oscillators.forEach(o =>
            o.stop(audioCtx.currentTime + release)
        );

        lfos.forEach(l =>
            l.lfo.stop(audioCtx.currentTime + release)
        );

        delete activeNotes[key];
        rebalanceGains();
    }
}

});