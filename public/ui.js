export function initUI(callbacks) {
    const playBtn = document.getElementById("playBtn");
    const debugBtn = document.getElementById("debugBtn");
    const cameraModeBtn = document.getElementById("cameraModeBtn");
    const respawnBtn = document.getElementById("respawnBtn");
    const fovSlider = document.getElementById("fovSlider");
    const sensSlider = document.getElementById("mouseSensSlider");
    const brightnessSlider = document.getElementById("brightnessSlider");
    const menu = document.getElementById("mainMenu");

    const fovVal = document.getElementById("fovVal");
    const sensVal = document.getElementById("sensVal");
    const brightnessVal = document.getElementById("brightnessVal");

    playBtn.onclick = () => callbacks.onPlay();

    debugBtn.onclick = () => {
        const isVisible = callbacks.onToggleDebug();
        const fpsCounter = document.getElementById("fpsCounter");
        if (fpsCounter) {
            fpsCounter.style.display = isVisible ? "block" : "none";
        }
        debugBtn.innerText = isVisible ? "Hide Debug" : "Show Debug";
    };

    cameraModeBtn.onclick = () => {
        const isFirstPerson = callbacks.onToggleCamera();
        cameraModeBtn.innerText = isFirstPerson ? "Switch to Third Person" : "Switch to First Person";
    };

    respawnBtn.onclick = () => callbacks.onRespawn();

    fovSlider.oninput = () => {
        const val = parseFloat(fovSlider.value);
        if (fovVal) fovVal.innerText = val;
        callbacks.onSetFOV(val);
    };

    sensSlider.oninput = () => {
        const val = parseFloat(sensSlider.value);
        if (sensVal) sensVal.innerText = val;   
        callbacks.onSetSens(val);
    };

    brightnessSlider.oninput = () => {
        const val = parseFloat(brightnessSlider.value);
        if (brightnessVal) brightnessVal.innerText = val;
        callbacks.onSetBrightness(val);
    };

    menu.onclick = (e) => {
        if (e.target === menu) callbacks.onPlay();
    };
}

export function updateDebugHud(fps, pos, playerCount = 1) {
    const el = document.getElementById("fpsCounter");
    if (!el) return;
    
    if (el.style.display !== "none") {
        el.innerHTML = `
            FPS: ${fps}<br>
            POS: ${pos.x.toFixed(2)}, ${pos.y.toFixed(2)}, ${pos.z.toFixed(2)}<br>
            PLAYERS: ${playerCount}
        `;
    }
}

export function toggleMenu(show) {
    const menu = document.getElementById("mainMenu");
    if (menu) {
        menu.style.display = show ? "flex" : "none";
    }
}