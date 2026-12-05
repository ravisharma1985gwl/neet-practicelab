// Demo dataset: a 12-question mini test with 2 incorrect + 1 unattempted question,
// each with 5 practice MCQs (2 similar, 2 harder, 1 conceptual). Lets the app be explored without an API key.
import { pathToFileURL } from "node:url";
import { db, save, uid, upsertStudent } from "../lib/db.js";
import { classify } from "../lib/stats.js";

const O = (A, B, C, D) => ({ A, B, C, D });
const NCERT = { title: "NCERT Textbooks – ncert.nic.in", url: "https://ncert.nic.in/textbook.php" };
const NTA = { title: "NEET (UG) – National Testing Agency", url: "https://neet.nta.nic.in/" };

const base = (number, subject, chemBranch, chapter, topic, subtopic, difficulty, text, options, keyAnswer, studentAnswer) =>
  ({ number, subject, chemBranch, chapter, topic, subtopic, difficulty, text, options, diagram: "", keyAnswer, studentAnswer });

const P = (tier, question, options, correct, solution, explanation, status = "pending", hi = {}) => ({
  id: uid("pq_"), tier, question, questionHi: hi.questionHi || "", options, optionsHi: hi.optionsHi || {},
  correct, solution, solutionHi: hi.solutionHi || "", explanation, explanationHi: hi.explanationHi || "",
  status, verified: true, verifyNote: "", edited: false, createdAt: new Date().toISOString(),
});

function questions() {
  const qs = [
    base(1, "Physics", "None", "Units and Measurements", "Dimensional analysis", "Dimensions of constants", "Easy",
      "The dimensional formula of Planck's constant is:", O("[ML²T⁻¹]", "[MLT⁻¹]", "[ML²T⁻²]", "[MLT⁻²]"), "A", "A"),
    base(2, "Physics", "None", "Current Electricity", "Combination of resistors", "Parallel combination", "Easy",
      "Three resistors of 6 Ω each are connected in parallel. The equivalent resistance is:", O("18 Ω", "2 Ω", "3 Ω", "6 Ω"), "B", "B"),
    base(3, "Physics", "None", "Motion in a Plane", "Projectile motion", "Maximum height of a projectile", "Medium",
      "A body is projected with a speed of 20 m s⁻¹ at an angle of 30° with the horizontal. The maximum height reached is (g = 10 m s⁻²):", O("5 m", "10 m", "15 m", "20 m"), "A", "C"),
    base(4, "Chemistry", "Inorganic", "The p-Block Elements (Group 18)", "Noble gases", "Occurrence", "Easy",
      "Which noble gas is the most abundant in the atmosphere?", O("Helium", "Neon", "Argon", "Krypton"), "C", "C"),
    base(5, "Chemistry", "Organic", "Haloalkanes and Haloarenes", "Nucleophilic substitution", "SN1 reactivity", "Medium",
      "Which of the following undergoes an SN1 reaction fastest?", O("CH₃Br", "(CH₃)₃CBr", "CH₃CH₂Br", "(CH₃)₂CHBr"), "B", "B"),
    base(6, "Chemistry", "Physical", "Chemical Kinetics", "Integrated rate equations", "First-order reactions – half-life", "Medium",
      "The rate constant of a first-order reaction is 0.0693 min⁻¹. The time required for 75% completion of the reaction is:", O("10 min", "20 min", "30 min", "40 min"), "B", "NONE"),
    base(7, "Botany", "None", "Photosynthesis in Higher Plants", "C₄ pathway", "Primary CO₂ acceptor and product", "Easy",
      "The first stable product of CO₂ fixation in C₄ plants is:", O("3-phosphoglyceric acid", "Oxaloacetic acid", "Ribulose bisphosphate", "Phosphoenolpyruvate"), "B", "B"),
    base(8, "Botany", "None", "Cell: The Unit of Life", "Prokaryotic cells", "Ribosomes", "Easy",
      "Ribosomes found in prokaryotic cells are of the type:", O("80S", "70S", "60S", "40S"), "B", "B"),
    base(9, "Botany", "None", "Morphology of Flowering Plants", "Description of families", "Aestivation", "Easy",
      "Vexillary aestivation is characteristic of the family:", O("Fabaceae", "Solanaceae", "Liliaceae", "Brassicaceae"), "A", "A"),
    base(10, "Zoology", "None", "Chemical Coordination and Integration", "Pituitary gland", "Hormones of the pars intermedia", "Medium",
      "Which of the following hormones is secreted by the pars intermedia of the pituitary gland?", O("Oxytocin", "Melanocyte stimulating hormone", "Adrenocorticotrophic hormone", "Prolactin"), "B", "A"),
    base(11, "Zoology", "None", "Human Reproduction", "Fertilisation", "Site of fertilisation", "Easy",
      "In humans, fertilisation normally takes place in the:", O("Ampullary–isthmic junction of the oviduct", "Uterine cavity", "Cervix", "Infundibulum"), "A", "A"),
    base(12, "Zoology", "None", "Body Fluids and Circulation", "Blood groups", "ABO grouping", "Easy",
      "Which blood group is known as the universal donor?", O("AB", "O", "A", "B"), "B", "B"),
  ];
  for (const q of qs) { q.status = classify(q.keyAnswer, q.studentAnswer); q.flags = []; q.practice = []; q.genStatus = q.status === "correct" ? "skipped" : "done"; }

  // ---- Q3: Physics, incorrect ----
  Object.assign(qs[2], {
    mistake: { category: "Wrong formula selection", reasoning: "Option C (15 m) is exactly u²cos²θ/2g = 400 × 0.75 / 20. The student used cos θ (horizontal component) instead of sin θ (vertical component) in the maximum-height formula." },
    conceptGap: "Resolving initial velocity into components and knowing that only the vertical component (u sin θ) decides maximum height and time of ascent.",
    coreConcept: "H = u² sin²θ / 2g; only vertical motion is decelerated by g.",
    pattern: "Single-step numerical on projectile parameters",
    ncertRef: "Class 11 Physics, Chapter 3 (Motion in a Plane), Projectile Motion",
    research: { notes: "NCERT Class 11 Physics, Motion in a Plane – projectile motion: time of maximum height tm = u sin θ / g, maximum height hm = (u sin θ)² / 2g, horizontal range R = u² sin 2θ / g. At the highest point the vertical velocity component is zero; the horizontal component u cos θ is unchanged. Common trap: using cos θ for the vertical component.", sources: [NCERT, NTA] },
    practice: [
      P("similar", "A stone is thrown from the ground with a speed of 30 m s⁻¹ at an angle of 60° above the horizontal. The time taken to reach the highest point and the maximum height are respectively (g = 10 m s⁻², √3 ≈ 1.732):",
        O("2.6 s, 33.75 m", "1.5 s, 11.25 m", "2.6 s, 45 m", "3.0 s, 33.75 m"), "A",
        "Vertical component = 30 sin 60° = 15√3 ≈ 25.98 m s⁻¹. t = u sin θ / g ≈ 2.6 s. H = (u sin θ)² / 2g = 675 / 20 = 33.75 m.",
        "Only the vertical component is decelerated by g. Option B uses cos 60° (the same mistake as in the test); option C ignores sin²θ (uses u²/2g); option D uses u/g for time.", "approved", {
          questionHi: "एक पत्थर को क्षैतिज से 60° के कोण पर 30 m s⁻¹ की चाल से ज़मीन से फेंका जाता है। उच्चतम बिंदु तक पहुँचने में लगा समय और अधिकतम ऊँचाई क्रमशः हैं (g = 10 m s⁻², √3 ≈ 1.732):",
          optionsHi: O("2.6 s, 33.75 m", "1.5 s, 11.25 m", "2.6 s, 45 m", "3.0 s, 33.75 m"),
          solutionHi: "ऊर्ध्वाधर घटक = 30 sin 60° = 15√3 ≈ 25.98 m s⁻¹। t = u sin θ / g ≈ 2.6 s। H = (u sin θ)² / 2g = 675 / 20 = 33.75 m।",
          explanationHi: "केवल ऊर्ध्वाधर घटक ही गुरुत्वीय त्वरण g से मंदित होता है। विकल्प B में cos 60° का उपयोग किया गया है; विकल्प C में sin²θ को छोड़ दिया गया है; विकल्प D में समय के लिए u/g का उपयोग किया गया है।",
        }),
      P("similar", "Two balls are projected with the same speed, one at 30° and the other at 60° to the horizontal. The ratio of their maximum heights (H₃₀ : H₆₀) is:",
        O("1 : 3", "3 : 1", "1 : √3", "1 : 1"), "A",
        "H ∝ sin²θ. H₃₀ / H₆₀ = sin²30° / sin²60° = (1/4) / (3/4) = 1/3.",
        "Complementary angles give equal ranges, not equal heights (so D is a trap). C uses sin θ instead of sin²θ; B inverts the ratio.", "approved", {
          questionHi: "दो गेंदों को समान चाल से क्षैतिज से क्रमशः 30° और 60° के कोण पर प्रक्षेपित किया जाता है। उनकी अधिकतम ऊँचाइयों का अनुपात (H₃₀ : H₆₀) है:",
          optionsHi: O("1 : 3", "3 : 1", "1 : √3", "1 : 1"),
          solutionHi: "H ∝ sin²θ। अतः H₃₀ / H₆₀ = sin²30° / sin²60° = (1/4) / (3/4) = 1/3।",
          explanationHi: "पूरक कोण समान परास देते हैं, समान ऊँचाई नहीं (अतः D भ्रामक है)। विकल्प C में sin²θ के स्थान पर sin θ का उपयोग किया गया है; B अनुपात को उलट देता है।",
        }),
      P("harder", "For a projectile launched from level ground, the maximum height attained equals the horizontal range. The angle of projection with the horizontal is:",
        O("tan⁻¹(4)", "tan⁻¹(1/4)", "45°", "tan⁻¹(2)"), "A",
        "u² sin²θ / 2g = 2u² sin θ cos θ / g ⇒ sin θ / 2 = 2 cos θ ⇒ tan θ = 4.",
        "Equating the height and range formulas correctly requires the right component in each. 45° gives maximum range, not H = R; tan⁻¹(2) comes from dropping the factor 2 in R = u² sin 2θ / g.", "approved", {
          questionHi: "समतल भूमि से प्रक्षेपित किसी प्रक्षेप्य की प्राप्त अधिकतम ऊँचाई उसके क्षैतिज परास के बराबर है। क्षैतिज से प्रक्षेपण कोण है:",
          optionsHi: O("tan⁻¹(4)", "tan⁻¹(1/4)", "45°", "tan⁻¹(2)"),
          solutionHi: "u² sin²θ / 2g = 2u² sin θ cos θ / g ⇒ sin θ / 2 = 2 cos θ ⇒ tan θ = 4।",
          explanationHi: "ऊँचाई और परास के सूत्रों को बराबर करने के लिए प्रत्येक में सही घटक आवश्यक है। 45° अधिकतम परास देता है, H = R नहीं; tan⁻¹(2) परास के सूत्र से गुणक 2 छूटने पर आता है।",
        }),
      P("harder", "A ball is projected from the ground with velocity (6 î + 8 ĵ) m s⁻¹, where ĵ is vertically upward. The maximum height and horizontal range are respectively (g = 10 m s⁻²):",
        O("3.2 m, 9.6 m", "1.8 m, 9.6 m", "3.2 m, 4.8 m", "6.4 m, 9.6 m"), "A",
        "uᵧ = 8, uₓ = 6. H = uᵧ² / 2g = 64 / 20 = 3.2 m. T = 2uᵧ / g = 1.6 s. R = uₓ T = 9.6 m.",
        "Here the components are given directly. B uses the horizontal component for height (the original mistake); C uses only the time of ascent for range; D omits the factor 2 in H.", "approved", {
          questionHi: "एक गेंद को ज़मीन से (6 î + 8 ĵ) m s⁻¹ वेग से प्रक्षेपित किया जाता है, जहाँ ĵ ऊर्ध्वाधर ऊपर की ओर है। अधिकतम ऊँचाई और क्षैतिज परास क्रमशः हैं (g = 10 m s⁻²):",
          optionsHi: O("3.2 m, 9.6 m", "1.8 m, 9.6 m", "3.2 m, 4.8 m", "6.4 m, 9.6 m"),
          solutionHi: "uᵧ = 8, uₓ = 6। H = uᵧ² / 2g = 64 / 20 = 3.2 m। T = 2uᵧ / g = 1.6 s। R = uₓ T = 9.6 m।",
          explanationHi: "यहाँ वेग के घटक सीधे दिए गए हैं। B में ऊँचाई के लिए क्षैतिज घटक का उपयोग किया गया है; C में परास के लिए केवल चढ़ने का समय लिया गया है; D में H से 2 छूट गया है।",
        }),
      P("conceptual", "At the highest point of the path of a projectile (air resistance neglected), which statement is correct?",
        O("The velocity of the projectile is zero", "The acceleration of the projectile is zero", "The velocity is perpendicular to the acceleration", "The kinetic energy of the projectile is zero"), "C",
        "At the top, vᵧ = 0 but vₓ = u cos θ ≠ 0, so velocity is horizontal. Acceleration is g, vertically downward. Hence velocity ⟂ acceleration.",
        "This is why only u sin θ is used for maximum height: the horizontal component never changes. A and D wrongly assume the body stops; B confuses zero vertical velocity with zero acceleration.", "approved", {
          questionHi: "किसी प्रक्षेप्य के पथ के उच्चतम बिंदु पर (वायु प्रतिरोध नगण्य मानते हुए), कौन-सा कथन सही है?",
          optionsHi: O("प्रक्षेप्य का वेग शून्य होता है", "प्रक्षेप्य का त्वरण शून्य होता है", "वेग, त्वरण के लंबवत होता है", "प्रक्षेप्य की गतिज ऊर्जा शून्य होती है"),
          solutionHi: "शीर्ष बिंदु पर vᵧ = 0 लेकिन vₓ = u cos θ ≠ 0 होता है, अतः वेग क्षैतिज होता है। त्वरण g ऊर्ध्वाधर नीचे की ओर है। इसलिए वेग ⟂ त्वरण।",
          explanationHi: "क्षैतिज घटक कभी नहीं बदलता। A और D गलत मानते हैं कि वस्तु रुक जाती है; B शून्य ऊर्ध्वाधर वेग को शून्य त्वरण समझ लेता है।",
        }),
    ],
  });

  // ---- Q6: Chemistry (Physical), unattempted ----
  Object.assign(qs[5], {
    mistake: null,
    conceptGap: "Linking the rate constant to half-life (t½ = 0.693/k) and expressing percentage completion as a number of half-lives for first-order reactions.",
    coreConcept: "For first-order reactions t½ = 0.693/k is independent of initial concentration; n half-lives leave (1/2)ⁿ of the reactant.",
    pattern: "Numerical: time for a given percentage completion of a first-order reaction",
    ncertRef: "Class 12 Chemistry, Chapter 3 (Chemical Kinetics), Integrated Rate Equations – half-life",
    research: { notes: "NCERT Class 12 Chemistry, Chemical Kinetics: for a first-order reaction k = (2.303/t) log([R]₀/[R]) and t½ = 0.693/k, independent of [R]₀. 75% completion = 2 half-lives, 87.5% = 3 half-lives, 99.9% ≈ 10 half-lives. Topic is in the current NEET (UG) syllabus.", sources: [NCERT, NTA] },
    practice: [
      P("similar", "A first-order reaction is 50% complete in 30 minutes. The time required for 87.5% completion of the reaction is:",
        O("60 min", "90 min", "120 min", "45 min"), "B",
        "t½ = 30 min. 87.5% complete ⇒ 12.5% = 1/8 remains = (1/2)³ ⇒ 3 half-lives = 90 min.",
        "For first-order reactions every half-life removes half of what remains, so 50% → 75% → 87.5% takes three equal intervals. 60 min corresponds to 75% completion.", "pending", {
          questionHi: "एक प्रथम कोटि की अभिक्रिया 30 मिनट में 50% पूर्ण होती है। अभिक्रिया के 87.5% पूर्ण होने में लगने वाला समय है:",
          optionsHi: O("60 min", "90 min", "120 min", "45 min"),
          solutionHi: "t½ = 30 min। 87.5% पूर्ण ⇒ 12.5% = 1/8 शेष = (1/2)³ ⇒ 3 अर्ध-आयु = 90 min।",
          explanationHi: "प्रथम कोटि की अभिक्रिया में प्रत्येक अर्ध-आयु में शेष अभिकारक का आधा भाग घटता है, अतः 50% → 75% → 87.5% में तीन समान अंतराल लगते हैं। 60 min का अर्थ 75% पूर्णता है।",
        }),
      P("similar", "For a first-order reaction, k = 2.303 × 10⁻² s⁻¹. The time taken for the reactant concentration to fall to one-tenth of its initial value is:",
        O("10 s", "100 s", "230.3 s", "1000 s"), "B",
        "t = (2.303/k) log([R]₀/[R]) = (2.303 / 2.303 × 10⁻²) × log 10 = 100 × 1 = 100 s.",
        "Uses the integrated first-order equation directly. 230.3 s comes from forgetting to cancel 2.303; 10 s and 1000 s come from power-of-ten errors.", "pending", {
          questionHi: "एक प्रथम कोटि अभिक्रिया के लिए k = 2.303 × 10⁻² s⁻¹ है। अभिकारक की सांद्रता को प्रारंभिक मान के दसवें भाग तक घटने में लगा समय है:",
          optionsHi: O("10 s", "100 s", "230.3 s", "1000 s"),
          solutionHi: "t = (2.303/k) log([R]₀/[R]) = (2.303 / 2.303 × 10⁻²) × log 10 = 100 × 1 = 100 s।",
          explanationHi: "सीधे समाकलित प्रथम कोटि समीकरण का उपयोग होता है। 230.3 s गुणक 2.303 को न काटने से आता है; 10 s और 1000 s घात की त्रुटि से आते हैं।",
        }),
      P("harder", "The time required for 99.9% completion of a first-order reaction is approximately how many times its half-life?",
        O("2", "5", "10", "100"), "C",
        "t₉₉.₉ = (2.303/k) log(1000) = 6.909/k. t½ = 0.693/k. Ratio ≈ 6.909 / 0.693 ≈ 10.",
        "A classic NCERT-based relation. 99.9% completion means [R] = [R]₀/1000 and 2¹⁰ ≈ 1000, so about ten half-lives.", "pending", {
          questionHi: "एक प्रथम कोटि की अभिक्रिया के 99.9% पूर्ण होने में लगने वाला समय इसकी अर्ध-आयु का लगभग कितने गुना होता है?",
          optionsHi: O("2", "5", "10", "100"),
          solutionHi: "t₉₉.₉ = (2.303/k) log(1000) = 6.909/k तथा t½ = 0.693/k। अनुपात ≈ 6.909 / 0.693 ≈ 10।",
          explanationHi: "यह NCERT का मानक संबंध है। 99.9% पूर्ण होने का अर्थ है [R] = [R]₀/1000 और 2¹⁰ ≈ 1000, अतः लगभग दस अर्ध-आयु लगती हैं।",
        }),
      P("harder", "A first-order reaction takes 40 minutes for 75% completion. What percentage of the reactant remains after 60 minutes?",
        O("12.5%", "25%", "6.25%", "87.5%"), "A",
        "75% completion = 2 half-lives ⇒ t½ = 20 min. 60 min = 3 half-lives ⇒ (1/2)³ = 12.5% remains.",
        "Requires working backwards from percentage completion to t½ first. 87.5% is the amount reacted, not remaining; 6.25% is four half-lives.", "pending", {
          questionHi: "एक प्रथम कोटि अभिक्रिया को 75% पूर्ण होने में 40 मिनट लगते हैं। 60 मिनट के बाद अभिकारक का कितना प्रतिशत शेष रहेगा?",
          optionsHi: O("12.5%", "25%", "6.25%", "87.5%"),
          solutionHi: "75% पूर्णता = 2 अर्ध-आयु ⇒ t½ = 20 min। 60 min = 3 अर्ध-आयु ⇒ (1/2)³ = 12.5% शेष।",
          explanationHi: "पहले 75% पूर्णता से t½ निकालना होता है। 87.5% अभिकृत मात्रा है, शेष नहीं; 6.25% चार अर्ध-आयु का मान है।",
        }),
      P("conceptual", "Which of the following statements about the half-life of a first-order reaction is correct?",
        O("It is independent of the initial concentration of the reactant", "It is directly proportional to the initial concentration", "It is inversely proportional to the initial concentration", "It is proportional to the square of the initial concentration"), "A",
        "From the integrated equation, t½ = 0.693/k, which contains no concentration term.",
        "This is why percentage-completion problems can be solved by counting half-lives. B describes zero-order reactions (t½ = [R]₀/2k).", "pending", {
          questionHi: "प्रथम कोटि की अभिक्रिया की अर्ध-आयु के संबंध में निम्नलिखित में से कौन-सा कथन सही है?",
          optionsHi: O("यह अभिकारक की प्रारंभिक सांद्रता पर निर्भर नहीं करती", "यह प्रारंभिक सांद्रता के समानुपाती होती है", "यह प्रारंभिक सांद्रता के व्युत्क्रमानुपाती होती है", "यह प्रारंभिक सांद्रता के वर्ग के समानुपाती होती है"),
          solutionHi: "समाकलित समीकरण से t½ = 0.693/k प्राप्त होता है, जिसमें सांद्रता का कोई पद नहीं है।",
          explanationHi: "इसी कारण प्रतिशत-पूर्णता के प्रश्नों को अर्ध-आयु गिनकर हल किया जा सकता है। B शून्य-कोटि अभिक्रिया (t½ = [R]₀/2k) का गुण है।",
        }),
    ],
  });

  // ---- Q10: Zoology, incorrect ----
  Object.assign(qs[9], {
    mistake: { category: "Conceptual error", reasoning: "The student chose oxytocin, which is released from the neurohypophysis (pars nervosa). This suggests confusion between the parts of the pituitary – the posterior lobe stores and releases hormones made by the hypothalamus, while the pars intermedia secretes only MSH." },
    conceptGap: "Structure of the pituitary (adenohypophysis: pars distalis + pars intermedia; neurohypophysis: pars nervosa) and which hormones each part secretes or releases.",
    coreConcept: "Pars intermedia secretes only MSH; pars distalis secretes GH, PRL, TSH, ACTH, LH, FSH; neurohypophysis stores and releases oxytocin and vasopressin synthesised by the hypothalamus.",
    pattern: "Direct NCERT fact recall on endocrine gland structure",
    ncertRef: "Class 11 Biology, Chapter 19 (Chemical Coordination and Integration), The Pituitary Gland",
    research: { notes: "NCERT Class 11 Biology, Chemical Coordination and Integration: the pituitary is divided into adenohypophysis (pars distalis and pars intermedia) and neurohypophysis (pars nervosa). Pars distalis produces GH, PRL, TSH, ACTH, LH and FSH. Pars intermedia secretes only MSH; in humans it is almost merged with the pars distalis. Neurohypophysis stores and releases oxytocin and vasopressin, which are actually synthesised by the hypothalamus. Vasopressin (ADH) acts on the distal tubules to reabsorb water; its deficiency causes diabetes insipidus.", sources: [NCERT, NTA] },
    practice: [
      P("similar", "Which hormone is stored in and released by the neurohypophysis (pars nervosa)?",
        O("Vasopressin", "Melanocyte stimulating hormone", "Thyroid stimulating hormone", "Luteinising hormone"), "A",
        "NCERT: the neurohypophysis stores and releases oxytocin and vasopressin, which are synthesised by the hypothalamus and transported axonally.",
        "MSH comes from the pars intermedia; TSH and LH come from the pars distalis.", "pending", {
          questionHi: "निम्नलिखित में से कौन-सा हार्मोन न्यूरोहाइपोफिसिस (पार्स नर्वोसा) द्वारा संग्रहित और स्रावित किया जाता है?",
          optionsHi: O("वैसोप्रेसिन", "मेलानोसाइट प्रेरक हार्मोन", "थायरॉइड प्रेरक हार्मोन", "ल्यूटीनाइजिंग हार्मोन"),
          solutionHi: "NCERT के अनुसार न्यूरोहाइपोफिसिस ऑक्सीटोसिन और वैसोप्रेसिन का संग्रह तथा स्राव करता है, जिनका संश्लेषण हाइपोथैलेमस में होता है।",
          explanationHi: "MSH पार्स इंटरमीडिया से और TSH तथा LH पार्स डिस्टैलिस से स्रावित होते हैं।",
        }),
      P("similar", "Which pair of hormones is secreted by the pars distalis of the pituitary?",
        O("Growth hormone and ACTH", "MSH and oxytocin", "Oxytocin and ADH", "MSH and ADH"), "A",
        "Pars distalis (anterior pituitary) secretes GH, PRL, TSH, ACTH, LH and FSH.",
        "Every distractor contains MSH (pars intermedia) or oxytocin/ADH (neurohypophysis), testing the same part-to-hormone mapping as the original.", "pending", {
          questionHi: "पीयूष ग्रंथि के पार्स डिस्टैलिस द्वारा स्रावित होने वाले हार्मोनों का सही युग्म कौन-सा है?",
          optionsHi: O("वृद्धि हार्मोन (GH) और ACTH", "MSH और ऑक्सीटोसिन", "ऑक्सीटोसिन और ADH", "MSH और ADH"),
          solutionHi: "पार्स डिस्टैलिस (अग्र पीयूष) GH, PRL, TSH, ACTH, LH और FSH का स्राव करता है।",
          explanationHi: "अन्य सभी विकल्पों में MSH (पार्स इंटरमीडिया) या ऑक्सीटोसिन/ADH (न्यूरोहाइपोफिसिस) शामिल हैं।",
        }),
      P("harder", "Statement I: Oxytocin and vasopressin are synthesised in the posterior pituitary.\nStatement II: In humans, the pars intermedia is almost merged with the pars distalis.\nChoose the correct option.",
        O("Both Statement I and Statement II are true", "Both Statement I and Statement II are false", "Statement I is true but Statement II is false", "Statement I is false but Statement II is true"), "D",
        "Statement I is false: these hormones are synthesised by hypothalamic neurons and only stored/released by the posterior pituitary. Statement II is true as stated in NCERT.",
        "Distinguishes 'synthesised by' from 'released by' – the exact confusion behind choosing oxytocin in the test.", "pending", {
          questionHi: "कथन I: ऑक्सीटोसिन और वैसोप्रेसिन का संश्लेषण पश्च पीयूष ग्रंथि में होता है।\nकथन II: मनुष्य में, पार्स इंटरमीडिया लगभग पार्स डिस्टैलिस से संलयित होता है।\nसही विकल्प चुनिए।",
          optionsHi: O("कथन I और कथन II दोनों सत्य हैं", "कथन I और कथन II दोनों असत्य हैं", "कथन I सत्य है लेकिन कथन II असत्य है", "कथन I असत्य है लेकिन कथन II सत्य है"),
          solutionHi: "कथन I असत्य है: ये हार्मोन हाइपोथैलेमस की तंत्रिका कोशिकाओं में संश्लेषित होते हैं और पश्च पीयूष द्वारा केवल संग्रहित/स्रावित होते हैं। कथन II NCERT के अनुसार सत्य है।",
          explanationHi: "यह प्रश्न 'संश्लेषण' और 'स्राव' के बीच अंतर को स्पष्ट करता है।",
        }),
      P("harder", "Which of the following hormone–source/function pairs is INCORRECTLY matched?",
        O("MSH – regulates pigmentation of the skin", "Oxytocin – contraction of uterine muscles during childbirth", "Vasopressin – reabsorption of water at the distal tubules", "Prolactin – secreted by the pars intermedia"), "D",
        "Prolactin is secreted by the pars distalis. The other three pairs are correct per NCERT.",
        "An exception-based version of the same concept: it requires knowing which lobe each hormone comes from, not just its function.", "pending", {
          questionHi: "निम्नलिखित में से कौन-सा हार्मोन–स्रोत/कार्य युग्म गलत सुमेलित है?",
          optionsHi: O("MSH – त्वचा के वर्णक का नियमन", "ऑक्सीटोसिन – प्रसव के समय गर्भाशय की पेशियों का संकुचन", "वैसोप्रेसिन – दूरस्थ नलिकाओं में जल का पुनःअवशोषण", "प्रोलैक्टिन – पार्स इंटरमीडिया द्वारा स्रावित"),
          solutionHi: "प्रोलैक्टिन पार्स डिस्टैलिस द्वारा स्रावित होता है, न कि पार्स इंटरमीडिया द्वारा। शेष तीन युग्म NCERT के अनुसार सही हैं।",
          explanationHi: "यह अपवाद-आधारित प्रश्न प्रत्येक हार्मोन के सटीक स्राव स्थल की जाँच करता है।",
        }),
      P("conceptual", "The posterior pituitary is regarded as being under direct neural regulation of the hypothalamus because it:",
        O("Stores and releases hormones produced by hypothalamic neurons whose axons extend into it", "Synthesises all the tropic hormones of the body", "Receives releasing hormones through the hypophyseal portal system", "Secretes MSH in humans"), "A",
        "The neurohypophysis is made of axon terminals of hypothalamic neurons; oxytocin and vasopressin travel down these axons and are released into blood.",
        "C describes regulation of the adenohypophysis (portal system). B and D wrongly assign anterior/intermediate-lobe functions. Understanding this anatomy explains why oxytocin cannot be a pars intermedia hormone.", "pending", {
          questionHi: "पश्च पीयूष ग्रंथि को हाइपोथैलेमस के प्रत्यक्ष तंत्रिकीय नियंत्रण में माना जाता है क्योंकि यह:",
          optionsHi: O("हाइपोथैलेमस की तंत्रिका कोशिकाओं द्वारा निर्मित हार्मोनों को संग्रहित और स्रावित करती है जिनके एक्सॉन इसमें फैले होते हैं", "शरीर के सभी ट्रॉपिक हार्मोनों का संश्लेषण करती है", "हाइपोफाइसियल निवाहिका तंत्र द्वारा मोचक हार्मोन प्राप्त करती है", "मनुष्यों में MSH का स्राव करती है"),
          solutionHi: "न्यूरोहाइपोफिसिस हाइपोथैलेमिक तंत्रिका कोशिकाओं के एक्सॉन सिरों से बना होता है; ऑक्सीटोसिन और वैसोप्रेसिन इन्हीं एक्सॉनों से होकर रक्त में स्रावित होते हैं।",
          explanationHi: "विकल्प C एडिनोहाइपोफिसिस के निवाहिका तंत्र को दर्शाता है, जबकि B और D अग्र/मध्य भाग के कार्य हैं।",
        }),
    ],
  });
  return qs;
}

export function loadDemo() {
  const existing = db.state.analyses.find((a) => a.demo);
  if (existing) return existing;
  const s = upsertStudent({ name: "Aarav Sharma (demo)", roll: "DEMO-101", batch: "NEET 2027 – Morning" });
  const a = {
    id: uid("an_"), demo: true, studentId: s.id, studentName: s.name, roll: s.roll, batch: s.batch,
    testName: "Mini Mock Test 1 (demo data)", createdAt: new Date().toISOString(), status: "ready",
    progress: { stage: "Complete" }, files: { paper: [], response: [], key: [] },
    extractionNotes: "Demo data – no files were uploaded.", questions: questions(),
  };
  db.state.analyses.push(a);
  return a;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = loadDemo();
  await save();
  console.log("Demo analysis loaded:", a.id);
}
