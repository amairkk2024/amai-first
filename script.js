import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

// ==========================================
// 1. SUPABASE INITIALIZATION
// ==========================================

const SUPABASE_URL = "https://ccjygeoxaoomhonwenqw.supabase.co";
const SUPABASE_KEY = "sb_publishable_rPFLHItf9TI4P_i14P5bqw_tD5dz6mk";

const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_KEY
);

const SUPERADMIN_PASSCODE = "SUPERADMIN2026";

let selectedRole = null;
let isEmergencyActive = false;
let emergencyInterval = null;
let activeRescueTarget = null;
let compassInterval = null;

let dismissedVolunteerSOS = new Set();
let dismissedCommandSOS = new Set();

// ==========================================
// 2. GPS STATE
// ==========================================

let verifiedGpsCoords = null;
let gpsWatchId = null;

// ==========================================
// 3. MAP STATE
// ==========================================

let victimMapInstance = null;
let victimMarkers = {};

let volunteerMapInstance = null;
let volunteerMarkers = {};

let staffMapInstances = {};
let staffMarkers = {};

// ==========================================
// 4. HARDWARE GPS WATCHER
// ==========================================

function startHardwareGpsWatcher() {

    if (!navigator.geolocation) {
        console.warn("Geolocation is not supported.");
        return;
    }

    if (gpsWatchId !== null) {
        navigator.geolocation.clearWatch(gpsWatchId);
    }

    gpsWatchId = navigator.geolocation.watchPosition(

        async (position) => {

            const latitude = Number(position.coords.latitude);
            const longitude = Number(position.coords.longitude);

            verifiedGpsCoords = {
                latitude,
                longitude
            };

            const userId =
                localStorage.getItem("touristSafetyUserId");

            const isStaffActive =
                sessionStorage.getItem("staffAuthenticated") === "true";

            const staffZone =
                sessionStorage.getItem("staffZoneCode");

            // --------------------------------------
            // Save tourist / volunteer location
            // --------------------------------------

            if (userId) {

                const { error } = await supabase
                    .from("locations")
                    .insert({
                        user_id: userId,
                        latitude,
                        longitude
                    });

                if (error) {
                    console.error(
                        "Location insert error:",
                        error
                    );
                }
            }

            // --------------------------------------
            // Save command-center location
            // --------------------------------------

            if (isStaffActive && staffZone) {

                const { error } = await supabase
                    .from("command_center_location")
                    .upsert({
                        id: `HQ_${staffZone}`,
                        zone_code: staffZone,
                        latitude,
                        longitude,
                        updated_at: new Date().toISOString()
                    });

                if (error) {
                    console.error(
                        "HQ location error:",
                        error
                    );
                }
            }
        },

        (error) => {

            console.warn(
                "GPS watch error:",
                error.message
            );
        },

        {
            enableHighAccuracy: true,
            timeout: 8000,
            maximumAge: 3000
        }
    );
}

startHardwareGpsWatcher();

// ==========================================
// 5. QUICK GPS
// ==========================================

async function getQuickHardwareGps() {

    if (verifiedGpsCoords) {
        return verifiedGpsCoords;
    }

    return new Promise((resolve) => {

        let resolved = false;

        const fallback = {
            latitude: 18.9894,
            longitude: 73.1175
        };

        const safetyTimeout = setTimeout(() => {

            if (!resolved) {

                resolved = true;
                resolve(fallback);
            }

        }, 3000);

        if (!navigator.geolocation) {

            clearTimeout(safetyTimeout);
            resolved = true;
            resolve(fallback);
            return;
        }

        navigator.geolocation.getCurrentPosition(

            (position) => {

                if (resolved) return;

                resolved = true;

                clearTimeout(safetyTimeout);

                verifiedGpsCoords = {
                    latitude: Number(
                        position.coords.latitude
                    ),
                    longitude: Number(
                        position.coords.longitude
                    )
                };

                resolve(verifiedGpsCoords);
            },

            () => {

                if (resolved) return;

                resolved = true;

                clearTimeout(safetyTimeout);

                resolve(fallback);
            },

            {
                enableHighAccuracy: true,
                timeout: 2800,
                maximumAge: 5000
            }
        );
    });
}

// ==========================================
// 6. COMMAND CENTER GPS
// ==========================================

async function getLiveCommandHQCoords(zoneCode) {

    if (!zoneCode) {
        return await getQuickHardwareGps();
    }

    const { data, error } = await supabase
        .from("command_center_location")
        .select("latitude, longitude")
        .eq("id", `HQ_${zoneCode}`)
        .maybeSingle();

    if (!error && data) {

        if (
            data.latitude !== null &&
            data.longitude !== null
        ) {

            return {
                latitude: Number(data.latitude),
                longitude: Number(data.longitude)
            };
        }
    }

    return await getQuickHardwareGps();
}

// ==========================================
// 7. EMERGENCY SIREN
// ==========================================

class SirenSynthesizer {

    constructor() {

        this.audioCtx = null;
        this.oscillator = null;
        this.gainNode = null;
        this.isPlaying = false;
        this.sirenLoop = null;
    }

    init() {

        if (!this.audioCtx) {

            const AudioContextClass =
                window.AudioContext ||
                window.webkitAudioContext;

            this.audioCtx =
                new AudioContextClass();
        }
    }

    start() {

        this.init();

        if (this.audioCtx.state === "suspended") {
            this.audioCtx.resume();
        }

        if (this.isPlaying) return;

        this.oscillator =
            this.audioCtx.createOscillator();

        this.gainNode =
            this.audioCtx.createGain();

        this.oscillator.type = "sawtooth";

        const time =
            this.audioCtx.currentTime;

        this.oscillator.frequency
            .setValueAtTime(600, time);

        this.oscillator.frequency
            .linearRampToValueAtTime(
                1000,
                time + 0.45
            );

        this.oscillator.frequency
            .linearRampToValueAtTime(
                600,
                time + 0.9
            );

        this.gainNode.gain
            .setValueAtTime(
                0.3,
                time
            );

        this.oscillator.connect(
            this.gainNode
        );

        this.gainNode.connect(
            this.audioCtx.destination
        );

        this.oscillator.start();

        this.isPlaying = true;

        this.sirenLoop = setInterval(() => {

            if (!this.isPlaying) return;

            const now =
                this.audioCtx.currentTime;

            this.oscillator.frequency
                .cancelScheduledValues(now);

            this.oscillator.frequency
                .setValueAtTime(600, now);

            this.oscillator.frequency
                .linearRampToValueAtTime(
                    1050,
                    now + 0.45
                );

            this.oscillator.frequency
                .linearRampToValueAtTime(
                    600,
                    now + 0.9
                );

        }, 900);
    }

    stop() {

        if (this.sirenLoop) {

            clearInterval(
                this.sirenLoop
            );

            this.sirenLoop = null;
        }

        if (
            this.oscillator &&
            this.isPlaying
        ) {

            this.oscillator.stop();
            this.oscillator.disconnect();

            this.isPlaying = false;
        }
    }
}

const siren =
    new SirenSynthesizer();

// ==========================================
// 8. DISTANCE CALCULATION
// ==========================================

function calculateDistanceKm(
    lat1,
    lon1,
    lat2,
    lon2
) {

    if (
        lat1 === undefined ||
        lon1 === undefined ||
        lat2 === undefined ||
        lon2 === undefined
    ) {
        return 0;
    }

    const R = 6371;

    const dLat =
        (lat2 - lat1) *
        (Math.PI / 180);

    const dLon =
        (lon2 - lon1) *
        (Math.PI / 180);

    const a =
        Math.sin(dLat / 2) *
        Math.sin(dLat / 2) +

        Math.cos(lat1 * Math.PI / 180) *
        Math.cos(lat2 * Math.PI / 180) *

        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);

    const c =
        2 *
        Math.atan2(
            Math.sqrt(a),
            Math.sqrt(1 - a)
        );

    return R * c;
}

// ==========================================
// 9. BEARING
// ==========================================

function calculateBearing(
    lat1,
    lon1,
    lat2,
    lon2
) {

    const dLon =
        (lon2 - lon1) *
        (Math.PI / 180);

    const y =
        Math.sin(dLon) *
        Math.cos(lat2 * Math.PI / 180);

    const x =
        Math.cos(lat1 * Math.PI / 180) *
        Math.sin(lat2 * Math.PI / 180) -

        Math.sin(lat1 * Math.PI / 180) *
        Math.cos(lat2 * Math.PI / 180) *
        Math.cos(dLon);

    let bearing =
        Math.atan2(y, x) *
        (180 / Math.PI);

    return (bearing + 360) % 360;
}

// ==========================================
// 10. ROUTE & ETA
// ==========================================

function calculateRouteAndETA(
    straightDistanceKm
) {

    const roadDistance =
        straightDistanceKm * 1.35;

    const averageSpeed = 40;

    const timeInMinutes =
        Math.ceil(
            (roadDistance / averageSpeed) *
            60
        );

    let etaText = "";

    if (straightDistanceKm < 0.05) {

        etaText =
            "Arrived (Same Spot)";

    } else if (timeInMinutes < 60) {

        etaText =
            `~${timeInMinutes} min driving`;

    } else {

        const hours =
            Math.floor(
                timeInMinutes / 60
            );

        const minutes =
            timeInMinutes % 60;

        etaText =
            `~${hours} hr ${minutes} min driving`;
    }

    return {
        roadDistanceKm: roadDistance,
        etaText
    };
}

// ==========================================
// 11. FORMAT DISTANCE
// ==========================================

function formatDistance(distanceKm) {

    if (distanceKm < 0.02) {
        return "0 m (Same Spot)";
    }

    if (distanceKm < 1) {

        return `${Math.round(
            distanceKm * 1000
        )} m`;
    }

    return `${distanceKm.toFixed(2)} km`;
}

// ==========================================
// 12. GOOGLE MAPS ROUTE
// ==========================================

function getGoogleMapsRouteUrl(
    originLat,
    originLon,
    destinationLat,
    destinationLon
) {

    return (
        "https://www.google.com/maps/dir/" +
        "?api=1" +
        `&origin=${originLat},${originLon}` +
        `&destination=${destinationLat},${destinationLon}` +
        "&travelmode=driving"
    );
}

// ==========================================
// 13. LEAFLET CUSTOM PIN
// ==========================================

function createLeafletCustomPin(
    type,
    title
) {

    return L.divIcon({

        className:
            "custom-map-pin",

        html:
            `<div class="pin-inner pin-${type}" title="${title}"></div>`,

        iconSize: [22, 22],

        iconAnchor: [11, 11]
    });
}

// ==========================================
// 14. PORTAL CONTROLLER
// ==========================================

window.switchPortal = function(portalId) {

    const portals = [
        "portalGateway",
        "userPortal",
        "staffPortal",
        "superAdminPortal"
    ];

    portals.forEach((id) => {

        const element =
            document.getElementById(id);

        if (element) {

            element.style.display =
                id === portalId
                    ? "block"
                    : "none";
        }
    });

    window.closeModal();
};

// ==========================================
// 15. ENTER USER MODE
// ==========================================

window.enterUserMode = function() {

    window.switchPortal(
        "userPortal"
    );

    updateUserStateView();

    checkVolunteerDistressSignals();

    checkVictimAidStatus();
};

// ==========================================
// 16. UPDATE USER STATE
// ==========================================

async function updateUserStateView() {

    const userId =
        localStorage.getItem(
            "touristSafetyUserId"
        );

    const loggedOutSection =
        document.getElementById(
            "loggedOutSection"
        );

    const loggedInSection =
        document.getElementById(
            "loggedInSection"
        );

    const nameElement =
        document.getElementById(
            "activeUserName"
        );

    const roleElement =
        document.getElementById(
            "activeUserRole"
        );

    const zoneElement =
        document.getElementById(
            "activeUserZoneCodeBadge"
        );

    // --------------------------------------
    // Logged out
    // --------------------------------------

    if (!userId) {

        if (loggedOutSection) {
            loggedOutSection.style.display =
                "block";
        }

        if (loggedInSection) {
            loggedInSection.style.display =
                "none";
        }

        return;
    }

    // --------------------------------------
    // Load profile
    // --------------------------------------

    const {
        data: profile,
        error
    } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", userId)
        .maybeSingle();

    if (error) {

        console.error(
            "Profile loading error:",
            error
        );

        return;
    }

    if (!profile) {

        localStorage.removeItem(
            "touristSafetyUserId"
        );

        if (loggedOutSection) {
            loggedOutSection.style.display =
                "block";
        }

        if (loggedInSection) {
            loggedInSection.style.display =
                "none";
        }

        return;
    }

    // --------------------------------------
    // Logged in
    // --------------------------------------

    if (loggedOutSection) {
        loggedOutSection.style.display =
            "none";
    }

    if (loggedInSection) {
        loggedInSection.style.display =
            "block";
    }

    if (nameElement) {
        nameElement.innerText =
            profile.name || "User";
    }

    if (roleElement) {

        roleElement.innerText = [
            profile.is_tourist
                ? "Tourist"
                : "",

            profile.is_volunteer
                ? "Volunteer"
                : ""

        ]
        .filter(Boolean)
        .join(" & ") || "User";
    }

    if (zoneElement) {

        zoneElement.innerText =
            profile.zone_code ||
            "GLOBAL";
    }

    // --------------------------------------
    // Check active SOS
    // --------------------------------------

    const {
        data: activeSOS
    } = await supabase
        .from("sos_events")
        .select("*")
        .eq("user_id", userId)
        .eq("status", "ACTIVE");

    const sosLabel =
        document.getElementById(
            "sosLabel"
        );

    if (
        activeSOS &&
        activeSOS.length > 0
    ) {

        isEmergencyActive = true;

        if (sosLabel) {
            sosLabel.innerText =
                "CANCEL SOS (ACTIVE)";
        }

        if (
            typeof triggerVisualAlarm ===
            "function"
        ) {
            triggerVisualAlarm(true);
        }

    } else {

        isEmergencyActive = false;

        if (sosLabel) {
            sosLabel.innerText =
                "SEND LIVE SOS";
        }

        if (
            typeof triggerVisualAlarm ===
            "function"
        ) {
            triggerVisualAlarm(false);
        }
    }
}

// ==========================================
// 17. SIGN OUT
// ==========================================

window.signOutCurrentUser = function() {

    localStorage.removeItem(
        "touristSafetyUserId"
    );

    dismissedVolunteerSOS.clear();

    if (
        typeof window.closeCompassView ===
        "function"
    ) {
        window.closeCompassView();
    }

    updateUserStateView();

    alert(
        "Signed out successfully."
    );
};

// ==========================================
// 18. STAFF LOGIN MODAL
// ==========================================

window.openStaffModal = function() {

    window.closeModal();

    const overlay =
        document.getElementById(
            "modalOverlay"
        );

    const modal =
        document.getElementById(
            "staffPasscodeModal"
        );

    if (overlay) {
        overlay.style.display =
            "flex";
    }

    if (modal) {
        modal.style.display =
            "block";
    }
};

// ==========================================
// 19. SUPER ADMIN LOGIN MODAL
// ==========================================

window.openSuperAdminModal = function() {

    window.closeModal();

    const overlay =
        document.getElementById(
            "modalOverlay"
        );

    const modal =
        document.getElementById(
            "superAdminAuthModal"
        );

    if (overlay) {
        overlay.style.display =
            "flex";
    }

    if (modal) {
        modal.style.display =
            "block";
    }
};

// ==========================================
// 20. CREATE ZONE MODAL
// ==========================================

window.openCreateZoneModal = function() {

    window.closeModal();

    const overlay =
        document.getElementById(
            "modalOverlay"
        );

    const modal =
        document.getElementById(
            "createZoneModal"
        );

    if (overlay) {
        overlay.style.display =
            "flex";
    }

    if (modal) {
        modal.style.display =
            "block";
    }
};

// ==========================================
// 21. SIGN-IN MODAL
// ==========================================

window.openSignInModal = function() {

    window.closeModal();

    const overlay =
        document.getElementById(
            "modalOverlay"
        );

    const modal =
        document.getElementById(
            "userSignInModal"
        );

    if (overlay) {
        overlay.style.display =
            "flex";
    }

    if (modal) {
        modal.style.display =
            "block";
    }
};

// ==========================================
// 22. REGISTRATION
// ==========================================

window.openRegistration = function(role) {

    selectedRole = role;

    window.closeModal();

    const overlay =
        document.getElementById(
            "modalOverlay"
        );

    const registration =
        document.getElementById(
            "registrationPage"
        );

    const title =
        document.getElementById(
            "registrationTitle"
        );

    const extraText =
        document.getElementById(
            "additionalRoleText"
        );

    if (overlay) {
        overlay.style.display =
            "flex";
    }

    if (registration) {
        registration.style.display =
            "block";
    }

    if (role === "tourist") {

        if (title) {
            title.innerText =
                "Tourist Registration";
        }

        if (extraText) {
            extraText.innerText =
                "Yes, I also want to register as a volunteer responder.";
        }

    } else {

        if (title) {
            title.innerText =
                "Volunteer Registration";
        }

        if (extraText) {
            extraText.innerText =
                "Yes, I also want to register as a protected tourist.";
        }
    }
};

// ==========================================
// 23. CLOSE MODALS
// ==========================================

window.closeModal = function() {

    const modalIds = [
        "modalOverlay",
        "registrationPage",
        "successPage",
        "staffPasscodeModal",
        "userSignInModal",
        "createZoneModal",
        "superAdminAuthModal"
    ];

    modalIds.forEach((id) => {

        const element =
            document.getElementById(id);

        if (element) {
            element.style.display =
                "none";
        }
    });
};

// ==========================================
// 24. EXIT STAFF PORTAL
// ==========================================

window.exitStaffPortal = function() {

    sessionStorage.removeItem(
        "staffAuthenticated"
    );

    sessionStorage.removeItem(
        "staffZoneCode"
    );

    window.switchPortal(
        "portalGateway"
    );
};

// ==========================================
// 25. EXIT SUPER ADMIN
// ==========================================

window.exitSuperAdminPortal = function() {

    sessionStorage.removeItem(
        "superAdminAuthenticated"
    );

    window.switchPortal(
        "portalGateway"
    );
};

// ==========================================
// 26. SUPER ADMIN MASTER MATRIX
// ==========================================

window.loadSuperAdminMatrix = async function() {

    const tableBody =
        document.getElementById(
            "superAdminTableBody"
        );

    const zonesContainer =
        document.getElementById(
            "saZonesCardsContainer"
        );

    if (!tableBody) return;

    try {

        const [
            zonesResponse,
            profilesResponse,
            sosResponse,
            locationsResponse,
            hqResponse
        ] = await Promise.all([

            supabase
                .from("destination_zones")
                .select("*")
                .order(
                    "created_at",
                    { ascending: false }
                ),

            supabase
                .from("profiles")
                .select("*")
                .order(
                    "created_at",
                    { ascending: false }
                ),

            supabase
                .from("sos_events")
                .select("*")
                .eq(
                    "status",
                    "ACTIVE"
                ),

            supabase
                .from("locations")
                .select("*")
                .order(
                    "created_at",
                    { ascending: false }
                ),

            supabase
                .from("command_center_location")
                .select("*")
        ]);

        const zones =
            zonesResponse.data || [];

        const profiles =
            profilesResponse.data || [];

        const activeSOS =
            sosResponse.data || [];

        const locations =
            locationsResponse.data || [];

        const headquarters =
            hqResponse.data || [];

        // --------------------------------------
        // Active SOS users
        // --------------------------------------

        const activeSOSUserIds =
            new Set(
                activeSOS.map(
                    event =>
                        String(event.user_id)
                )
            );

        // --------------------------------------
        // Latest user locations
        // --------------------------------------

        const userLocationMap = {};

        locations.forEach((location) => {

            const userId =
                String(location.user_id);

            if (!userLocationMap[userId]) {

                userLocationMap[userId] = {

                    latitude:
                        Number(
                            location.latitude
                        ),

                    longitude:
                        Number(
                            location.longitude
                        )
                };
            }
        });

        // --------------------------------------
        // Metrics
        // --------------------------------------

        const zonesCount =
            document.getElementById(
                "saZonesCount"
            );

        const staffCount =
            document.getElementById(
                "saStaffCount"
            );

        const touristsCount =
            document.getElementById(
                "saTouristsCount"
            );

        const sosCount =
            document.getElementById(
                "saSOSCount"
            );

        const zoneBadge =
            document.getElementById(
                "saZoneListBadge"
            );

        if (zonesCount) {
            zonesCount.innerText =
                zones.length;
        }

        if (staffCount) {
            staffCount.innerText =
                headquarters.length;
        }

        if (touristsCount) {

            touristsCount.innerText =
                profiles.filter(
                    profile =>
                        profile.is_tourist
                ).length;
        }

        if (sosCount) {

            sosCount.innerText =
                activeSOSUserIds.size;
        }

        if (zoneBadge) {

            zoneBadge.innerText =
                `${zones.length} Destination Zones Active`;
        }

        // --------------------------------------
        // Zone cards
        // --------------------------------------

        if (zonesContainer) {

            zonesContainer.innerHTML =
                zones.map(zone => `

                    <div class="zone-summary-card">

                        <strong>
                            📍 ${zone.zone_code}
                        </strong>

                        <small>
                            ${zone.zone_name}
                        </small>

                        <div
                            style="
                                margin-top:6px;
                                font-size:11px;
                                font-family:monospace;
                                color:#a7f3d0;
                            "
                        >
                            Passcode:
                            <b>
                                ${zone.passcode}
                            </b>
                        </div>

                    </div>

                `).join("");
        }

        // --------------------------------------
        // No users
        // --------------------------------------

        if (profiles.length === 0) {

            tableBody.innerHTML = `
                <tr>
                    <td
                        colspan="10"
                        style="
                            text-align:center;
                            opacity:0.7;
                        "
                    >
                        No profiles registered across any destination yet.
                    </td>
                </tr>
            `;

            return;
        }

        // --------------------------------------
        // Global table
        // --------------------------------------

        tableBody.innerHTML =
            profiles.map(profile => {

                const userId =
                    String(profile.id);

                const critical =
                    activeSOSUserIds.has(
                        userId
                    );

                const location =
                    userLocationMap[userId];

                const rowClass =
                    critical
                        ? "row-sos-red"
                        : "row-normal";

                const status =
                    critical

                        ? `
                            <span
                                class="status-tag tag-red"
                            >
                                🚨 SOS ACTIVE
                            </span>
                          `

                        : `
                            <span
                                class="status-tag tag-green"
                            >
                                Normal
                            </span>
                          `;

                const role =
                    [
                        profile.is_tourist
                            ? "Tourist"
                            : "",

                        profile.is_volunteer
                            ? "Volunteer"
                            : ""
                    ]
                    .filter(Boolean)
                    .join(" & ") ||
                    "User";

                const coordinates =
                    location

                        ? `${location.latitude.toFixed(4)}, ${location.longitude.toFixed(4)}`

                        : "GPS Syncing...";

                return `

                    <tr class="${rowClass}">

                        <td>
                            <strong
                                style="color:#ffd000;"
                            >
                                ${profile.zone_code || "GLOBAL"}
                            </strong>
                        </td>

                        <td>
                            ${status}
                        </td>

                        <td>
                            <strong>
                                ${profile.name || "Anonymous"}
                            </strong>
                        </td>

                        <td>
                            ${role}
                        </td>

                        <td>
                            ${profile.phone || "N/A"}
                        </td>

                        <td>
                            ${profile.blood_group || "N/A"}
                        </td>

                        <td>
                            ${profile.emergency_contact_1 || "N/A"}
                            (${profile.emergency_phone_1 || "N/A"})
                        </td>

                        <td>
                            ${profile.home_address || "N/A"}
                        </td>

                        <td class="coord-cell">
                            ${coordinates}
                        </td>

                        <td>
                            <button
                                class="refresh-btn"
                                onclick="viewUserOnMap('${profile.id}')"
                            >
                                📍 View
                            </button>
                        </td>

                    </tr>

                `;

            }).join("");

    } catch (error) {

        console.error(
            "Super Admin Load Error:",
            error
        );
    }
};

// ==========================================
// 27. STAFF MONITORING
// ==========================================

window.loadStaffMonitoringData = async function() {

    const tableBody =
        document.getElementById(
            "staffTableBody"
        );

    if (!tableBody) return;

    const currentZone =
        sessionStorage.getItem(
            "staffZoneCode"
        );

    if (!currentZone) return;

    const zoneHeader =
        document.getElementById(
            "staffZoneDisplayHeader"
        );

    if (zoneHeader) {
        zoneHeader.innerText =
            currentZone;
    }

    try {

        const [
            profilesResponse,
            sosResponse,
            locationsResponse,
            missionsResponse,
            commandHQ
        ] = await Promise.all([

            supabase
                .from("profiles")
                .select("*")
                .eq(
                    "zone_code",
                    currentZone
                )
                .order(
                    "created_at",
                    { ascending: false }
                ),

            supabase
                .from("sos_events")
                .select("*")
                .eq(
                    "zone_code",
                    currentZone
                )
                .eq(
                    "status",
                    "ACTIVE"
                ),

            supabase
                .from("locations")
                .select("*")
                .order(
                    "created_at",
                    { ascending: false }
                ),

            supabase
                .from("rescue_missions")
                .select("*")
                .eq(
                    "zone_code",
                    currentZone
                )
                .eq(
                    "status",
                    "EN_ROUTE"
                ),

            getLiveCommandHQCoords(
                currentZone
            )
        ]);

        const profiles =
            profilesResponse.data || [];

        const activeSOS =
            sosResponse.data || [];

        const locations =
            locationsResponse.data || [];

        const activeMissions =
            missionsResponse.data || [];

        const activeSOSUserIds =
            new Set(
                activeSOS.map(
                    event =>
                        String(event.user_id)
                )
            );

        const profileMap = {};

        profiles.forEach(profile => {

            profileMap[
                String(profile.id)
            ] = profile;

        });

        const userLocationMap = {};

        locations.forEach(location => {

            const userId =
                String(location.user_id);

            if (!userLocationMap[userId]) {

                userLocationMap[userId] = {

                    latitude:
                        Number(
                            location.latitude
                        ),

                    longitude:
                        Number(
                            location.longitude
                        )
                };
            }
        });

        // --------------------------------------
        // Metrics
        // --------------------------------------

        document.getElementById(
            "mTotal"
        ).innerText =
            profiles.length;

        document.getElementById(
            "mTourists"
        ).innerText =
            profiles.filter(
                profile =>
                    profile.is_tourist
            ).length;

        document.getElementById(
            "mVolunteers"
        ).innerText =
            profiles.filter(
                profile =>
                    profile.is_volunteer
            ).length;

        document.getElementById(
            "mSOS"
        ).innerText =
            activeSOSUserIds.size;

        // --------------------------------------
        // Dispatch queue
        // --------------------------------------

        const dispatchQueue =
            document.getElementById(
                "commandDispatchQueue"
            );

        const unhandled =
            activeSOS.filter(sos => {

                const dismissed =
                    dismissedCommandSOS.has(
                        String(sos.id)
                    );

                const alreadyDeployed =
                    activeMissions.some(
                        mission =>

                            mission.responder_type ===
                            "COMMAND_CENTER"

                            &&

                            String(
                                mission.target_user_id
                            ) ===
                            String(
                                sos.user_id
                            )
                    );

                return (
                    !dismissed &&
                    !alreadyDeployed
                );
            });

        if (
            dispatchQueue &&
            unhandled.length > 0
        ) {

            dispatchQueue.style.display =
                "flex";

            dispatchQueue.innerHTML =
                unhandled.map(sos => {

                    const victim =
                        profileMap[
                            String(
                                sos.user_id
                            )
                        ];

                    const victimName =
                        victim
                            ? victim.name
                            : "Person in Distress";

                    return `

                        <div class="command-action-box">

                            <div class="dispatch-header">

                                <span
                                    class="hud-pulse"
                                ></span>

                                <strong>
                                    CRITICAL ALERT
                                    (${currentZone}):
                                    ${victimName}
                                </strong>

                            </div>

                            <p>
                                Deploy ${currentZone}
                                Central Command
                                emergency team.
                            </p>

                            <button
                                class="hud-btn hud-yes-btn"
                                onclick="dispatchCommandRescue('${sos.id}', '${sos.user_id}')"
                            >
                                🚑 DEPLOY TEAM
                            </button>

                            <button
                                class="hud-btn hud-no-btn"
                                onclick="dismissCommandAlert('${sos.id}')"
                            >
                                ✕ DISMISS
                            </button>

                        </div>

                    `;
                }).join("");

        } else if (dispatchQueue) {

            dispatchQueue.style.display =
                "none";

            dispatchQueue.innerHTML =
                "";
        }

        // --------------------------------------
        // Staff table
        // --------------------------------------

        tableBody.innerHTML =
            profiles.map(profile => {

                const userId =
                    String(profile.id);

                const isSOS =
                    activeSOSUserIds.has(
                        userId
                    );

                const location =
                    userLocationMap[userId];

                const status =
                    isSOS

                        ? `
                            <span
                                class="status-tag tag-red"
                            >
                                🚨 SOS ACTIVE
                            </span>
                          `

                        : `
                            <span
                                class="status-tag tag-green"
                            >
                                Normal
                            </span>
                          `;

                const role =
                    [
                        profile.is_tourist
                            ? "Tourist"
                            : "",

                        profile.is_volunteer
                            ? "Volunteer"
                            : ""
                    ]
                    .filter(Boolean)
                    .join(" & ") ||
                    "User";

                const coordinates =
                    location

                        ? `${location.latitude.toFixed(4)}, ${location.longitude.toFixed(4)}`

                        : "GPS Syncing...";

                return `

                    <tr
                        class="${
                            isSOS
                                ? "row-sos-red"
                                : "row-normal"
                        }"
                    >

                        <td>
                            ${status}
                        </td>

                        <td>
                            <strong>
                                ${profile.name || "Anonymous"}
                            </strong>
                        </td>

                        <td>
                            ${role}
                        </td>

                        <td>
                            ${profile.phone || "N/A"}
                        </td>

                        <td>
                            ${profile.blood_group || "N/A"}
                        </td>

                        <td>
                            ${profile.emergency_contact_1 || "N/A"}
                            (${profile.emergency_phone_1 || "N/A"})
                        </td>

                        <td>
                            ${profile.home_address || "N/A"}
                        </td>

                        <td class="coord-cell">
                            ${coordinates}
                        </td>

                        <td>

                            <button
                                class="refresh-btn"
                                onclick="viewUserOnMap('${profile.id}')"
                            >
                                📍 View
                            </button>

                        </td>

                    </tr>

                `;

            }).join("");

    } catch (error) {

        console.error(
            "Staff monitoring error:",
            error
        );
    }
};

// ==========================================
// 28. DISMISS COMMAND ALERT
// ==========================================

window.dismissCommandAlert =
    function(sosId) {

        dismissedCommandSOS.add(
            String(sosId)
        );

        loadStaffMonitoringData();
    };

// ==========================================
// 29. INITIALIZATION
// ==========================================

document.addEventListener(
    "DOMContentLoaded",
    () => {

        console.log(
            "Tourist Safety Command Network initialized."
        );

        updateUserStateView();

        // --------------------------------------
        // Staff authentication
        // --------------------------------------

        if (
            sessionStorage.getItem(
                "staffAuthenticated"
            ) === "true"
        ) {

            const zone =
                sessionStorage.getItem(
                    "staffZoneCode"
                );

            if (zone) {

                window.switchPortal(
                    "staffPortal"
                );

                loadStaffMonitoringData();
            }
        }

        // --------------------------------------
        // Super admin authentication
        // --------------------------------------

        if (
            sessionStorage.getItem(
                "superAdminAuthenticated"
            ) === "true"
        ) {

            window.switchPortal(
                "superAdminPortal"
            );

            loadSuperAdminMatrix();
        }
    }
);