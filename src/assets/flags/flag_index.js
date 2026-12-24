// SVG flags (flag-icons 4x3) — bundled per-country so they render on every
// OS, including Windows where regional-indicator emoji have no glyphs. One per
// country in src/utils/countryCodes.js.
import FLAG_AE from "./ae.svg";
import FLAG_AR from "./ar.svg";
import FLAG_AT from "./at.svg";
import FLAG_AU from "./au.svg";
import FLAG_BE from "./be.svg";
import FLAG_BR from "./br.svg";
import FLAG_CA from "./ca.svg";
import FLAG_CH from "./ch.svg";
import FLAG_CL from "./cl.svg";
import FLAG_CN from "./cn.svg";
import FLAG_CY from "./cy.svg";
import FLAG_CZ from "./cz.svg";
import FLAG_DE from "./de.svg";
import FLAG_DK from "./dk.svg";
import FLAG_EG from "./eg.svg";
import FLAG_ES from "./es.svg";
import FLAG_FI from "./fi.svg";
import FLAG_FR from "./fr.svg";
import FLAG_GB from "./gb.svg";
import FLAG_GR from "./gr.svg";
import FLAG_HK from "./hk.svg";
import FLAG_HR from "./hr.svg";
import FLAG_HU from "./hu.svg";
import FLAG_ID from "./id.svg";
import FLAG_IE from "./ie.svg";
import FLAG_IL from "./il.svg";
import FLAG_IN from "./in.svg";
import FLAG_IT from "./it.svg";
import FLAG_JP from "./jp.svg";
import FLAG_KR from "./kr.svg";
import FLAG_MA from "./ma.svg";
import FLAG_MO from "./mo.svg";
import FLAG_MX from "./mx.svg";
import FLAG_MY from "./my.svg";
import FLAG_NL from "./nl.svg";
import FLAG_NO from "./no.svg";
import FLAG_NZ from "./nz.svg";
import FLAG_PL from "./pl.svg";
import FLAG_PT from "./pt.svg";
import FLAG_QA from "./qa.svg";
import FLAG_RO from "./ro.svg";
import FLAG_SE from "./se.svg";
import FLAG_SG from "./sg.svg";
import FLAG_SI from "./si.svg";
import FLAG_TH from "./th.svg";
import FLAG_TR from "./tr.svg";
import FLAG_TW from "./tw.svg";
import FLAG_US from "./us.svg";
import FLAG_VN from "./vn.svg";
import FLAG_ZA from "./za.svg";

const FLAG_SVGS = {
    ae: FLAG_AE,
    ar: FLAG_AR,
    at: FLAG_AT,
    au: FLAG_AU,
    be: FLAG_BE,
    br: FLAG_BR,
    ca: FLAG_CA,
    ch: FLAG_CH,
    cl: FLAG_CL,
    cn: FLAG_CN,
    cy: FLAG_CY,
    cz: FLAG_CZ,
    de: FLAG_DE,
    dk: FLAG_DK,
    eg: FLAG_EG,
    es: FLAG_ES,
    fi: FLAG_FI,
    fr: FLAG_FR,
    gb: FLAG_GB,
    gr: FLAG_GR,
    hk: FLAG_HK,
    hr: FLAG_HR,
    hu: FLAG_HU,
    id: FLAG_ID,
    ie: FLAG_IE,
    il: FLAG_IL,
    in: FLAG_IN,
    it: FLAG_IT,
    jp: FLAG_JP,
    kr: FLAG_KR,
    ma: FLAG_MA,
    mo: FLAG_MO,
    mx: FLAG_MX,
    my: FLAG_MY,
    nl: FLAG_NL,
    no: FLAG_NO,
    nz: FLAG_NZ,
    pl: FLAG_PL,
    pt: FLAG_PT,
    qa: FLAG_QA,
    ro: FLAG_RO,
    se: FLAG_SE,
    sg: FLAG_SG,
    si: FLAG_SI,
    th: FLAG_TH,
    tr: FLAG_TR,
    tw: FLAG_TW,
    us: FLAG_US,
    vn: FLAG_VN,
    za: FLAG_ZA,
};

export const getFlagSvg = (countryCode) =>
    countryCode ? (FLAG_SVGS[countryCode.toLowerCase()] ?? null) : null;
