// Single source of truth for tags. The website and the Discord bot both read this via /api/tags.
import { EXTRA } from "./tags-extra.js";
import { MORE } from "./tags-more.js";

const BASE_GROUPS = [
  { name: "Making", tags: ["Engineering", "Robotics", "Electronics", "Arduino", "Raspberry Pi", "3D Printing", "CAD", "Woodworking", "Metalworking", "Model Building", "LEGO", "Drones & RC", "Hardware Hacking", "Electronics Repair", "Soldering", "Leatherworking", "Ceramics", "Pottery", "Resin Art", "Laser Cutting", "CNC", "Welding", "Prototyping", "Mechatronics", "Microcontrollers", "ESP32", "Sensors", "IoT", "Smart Home", "Wearables", "PCB Design", "Circuit Design", "Power Electronics", "Audio Electronics", "Synthesizers", "Modular Synth", "Telescopes", "Clocks & Watches", "Bicycles", "E-Bikes", "Cars", "Motorcycles", "Boats", "Aircraft Models", "Rockets", "Machining", "Lathe Work", "Blacksmithing", "Knife Making", "Furniture", "Carpentry", "Tiny Houses"] },
  { name: "Code", tags: ["Programming", "Web Dev", "Python", "JavaScript", "Mobile Apps", "Game Dev", "Discord Bots", "AI & ML", "Data Science", "Cybersecurity", "Linux", "Open Source", "Modding", "Hackathon", "TypeScript", "Rust", "C++", "C#", "Unity", "Unreal Engine", "Godot", "Roblox", "DevOps", "APIs", "Go", "Java", "Kotlin", "Swift", "PHP", "Ruby", "Lua", "Bash", "SQL", "HTML & CSS", "React", "Vue", "Svelte", "Node.js", "Flask", "Django", "Docker", "Kubernetes", "Cloud", "Serverless", "WebAssembly", "Shaders", "Graphics Programming", "Algorithms", "Data Structures", "Competitive Programming", "Machine Learning", "Deep Learning", "Computer Vision", "NLP", "Chatbots", "Automation", "Scripting", "CLI Tools", "Browser Extensions", "Compilers", "Embedded Systems", "Testing", "Code Review", "Documentation"] },
  { name: "Games", tags: ["Minecraft", "Redstone", "Level Design", "Tabletop RPG", "Board Games", "Worldbuilding", "Pixel Art", "Speedrunning", "Esports", "Game Design", "Mapmaking", "Texture Packs", "Roleplay", "Emulation", "Retro Gaming", "Platformers", "Roguelikes", "RPG Maker", "Visual Novels", "Puzzle Games", "Strategy Games", "Survival Games", "Horror Games", "Card Games", "Chess", "Dungeons & Dragons", "Pathfinder", "Warhammer", "Miniatures", "Terrain Building", "Game Jams", "Game Art", "Game Audio", "Game Narrative", "Multiplayer", "VR", "AR", "Mods & Plugins", "Server Setup", "Minecraft Builds", "Custom Maps", "Scratch", "Gamification", "Arcade Cabinets", "Co-op Games"] },
  { name: "Science & Maths", tags: ["Science", "Physics", "Chemistry", "Biology", "Space", "Maths", "Sustainability", "Education", "Astronomy", "Geology", "Medicine", "Statistics", "Climate", "History", "Quantum Physics", "Astrophysics", "Neuroscience", "Genetics", "Ecology", "Marine Biology", "Botany", "Zoology", "Meteorology", "Oceanography", "Materials Science", "Nanotechnology", "Renewable Energy", "Solar Power", "Wind Power", "Batteries", "Electric Vehicles", "Recycling", "Water Conservation", "Pure Maths", "Geometry", "Algebra", "Calculus", "Probability", "Logic Puzzles", "Cryptography", "Paleontology", "Archaeology", "Citizen Science", "Engineering Research"] },
  { name: "Art & Design", tags: ["Design", "UI/UX", "Illustration", "Digital Art", "Animation", "Graphic Design", "Typography", "Architecture", "Interior Design", "Photography", "Film & Video", "Product Design", "Fashion", "Jewellery", "Calligraphy", "Concept Art", "Character Design", "3D Modelling", "Motion Graphics", "Logo Design", "Street Art", "Watercolour", "Oil Painting", "Acrylics", "Sketching", "Charcoal", "Comics", "Manga", "Webcomics", "Storyboarding", "Pixel Animation", "Stop Motion", "2D Animation", "3D Animation", "VFX", "Video Editing", "Colour Theory", "Layout Design", "Branding Design", "Packaging Design", "Poster Design", "Icon Design", "Web Design", "App Design", "Design Systems", "Wireframing", "Landscape Architecture", "Urban Planning", "Sculpture", "Printmaking", "Tattoo Design"] },
  { name: "Sound & Words", tags: ["Music", "Sound Design", "Writing", "Podcasting", "Songwriting", "Music Production", "Voice Acting", "Poetry", "Storytelling", "Journalism", "Beat Making", "Lo-fi", "Guitar", "Piano", "Drums", "Singing", "Mixing & Mastering", "Sound Effects", "Foley", "Audio Drama", "Screenwriting", "Fiction", "Fantasy Writing", "Sci-Fi Writing", "Blogging", "Copywriting", "Technical Writing", "Zines", "Book Design", "Translation", "Language Learning", "Public Speaking", "Debate", "Lyrics", "Film Scoring"] },
  { name: "Crafts & Life", tags: ["Crafts", "Sewing", "Knitting", "Papercraft", "Origami", "Cosplay", "Props", "Home Decor", "Gardening", "Cooking", "Fitness", "Embroidery", "Crochet", "Candle Making", "Baking", "Upcycling", "DIY", "Travel", "Pets", "Quilting", "Weaving", "Macrame", "Felting", "Soap Making", "Bookbinding", "Scrapbooking", "Beadwork", "Glasswork", "Mosaic", "Wood Burning", "Paper Quilling", "Pressed Flowers", "Terrariums", "Houseplants", "Vegetable Growing", "Composting", "Beekeeping", "Fermentation", "Home Brewing", "Barista", "Meal Prep", "Vegan Cooking", "Cake Decorating", "Running", "Cycling", "Yoga", "Hiking", "Camping", "Climbing", "Swimming", "Thrifting", "Minimalism", "Organisation", "Fishing"] },
  { name: "Business & Community", tags: ["Startups", "Marketing", "Branding", "Community", "Nonprofit", "Accessibility", "Freelancing", "E-commerce", "Product Management", "Fundraising", "Teaching", "Mentoring", "Volunteering", "Events", "Entrepreneurship", "Side Projects", "Indie Hacking", "SaaS", "Pricing", "Sales", "Customer Research", "SEO", "Social Media", "Content Creation", "YouTube", "Streaming", "Newsletters", "Crowdfunding", "Grants", "Charity", "Social Impact", "Leadership", "Project Management", "Agile", "Remote Work", "Productivity", "Networking", "Careers", "Portfolio"] },
  { name: "Tools", tags: ["Figma", "Blender", "Photoshop", "Procreate", "Canva", "Notion", "Obsidian", "GitHub", "Raspberry Pi Pico", "Home Assistant", "Adobe Illustrator", "After Effects", "Premiere Pro", "DaVinci Resolve", "Krita", "GIMP", "Inkscape", "Aseprite", "Fusion 360", "SolidWorks", "AutoCAD", "KiCad", "Tinkercad", "OBS", "Audacity", "FL Studio", "Ableton", "Logic Pro", "VS Code", "Git", "Replit", "Discord", "Trello", "Miro", "Google Sheets"] },
  { name: "Learning", tags: ["Study Notes", "Revision", "Exam Prep", "Homework Help", "Lesson Plans", "Workshops", "Courses", "Classroom Projects", "STEM", "STEAM", "School Projects", "University Projects", "Coding for Kids", "Self Taught", "Bootcamp", "Research", "Thesis", "Presentations", "Case Studies", "Reading Lists"] },
  { name: "Status", tags: ["Beginner Friendly", "Needs Feedback", "Work in Progress", "Finished", "Collab Wanted", "Prototype", "Seeking Mentor", "Open to Remix", "Looking for Testers", "Looking for Team", "Tutorial", "Idea Stage", "Concept", "Alpha", "Beta", "Released", "On Hold", "Paid Collab", "Weekend Project", "Long-term Project", "Student Project"] },
  { name: "Community & Collaboration", tags: ["Co-creation", "Open Source Contribution", "Community Challenge", "Build in Public", "Feedback Wanted", "Peer Review", "Accountability Partner", "Study Group", "Creative Team", "Remote Collaboration", "Jam Session", "Design Critique", "Beta Testing", "Playtesting", "Mentorship", "Learning Together", "Community Project", "Fan Project", "Accessibility Review", "Localization", "Translation Project", "Documentation Sprint", "Hack Club", "Open Call", "Volunteer Needed", "Contributor Wanted", "Collaboration Guide", "Resource Sharing", "Knowledge Base", "Showcase", "Behind the Scenes"] },
  { name: "Digital Products", tags: ["Landing Pages", "Web Apps", "Mobile UI", "SaaS Tools", "Browser Games", "Web Games", "Interactive Fiction", "No-Code", "Low-Code", "Automation Workflow", "AI Tools", "Prompt Engineering", "Data Visualisation", "Dashboards", "Maps", "API Integration", "Database Design", "Authentication", "Payments Integration", "Accessibility", "Responsive Design", "Performance", "Privacy by Design", "Security Review", "User Research", "Usability Testing", "Prototyping Tools", "Micro-SaaS", "Indie Product", "Digital Marketplace"] },
];
// Base groups + the described extra tags + the generated topic tags (duplicates are dropped, first spelling wins).
const groupNames = [...BASE_GROUPS.map((g) => g.name), ...Object.keys(EXTRA).filter((n) => !BASE_GROUPS.some((g) => g.name === n)), ...Object.keys(MORE).filter((n) => !BASE_GROUPS.some((g) => g.name === n) && !(n in EXTRA))];
const taken = new Set();
export const TAG_GROUPS = groupNames.map((name) => {
  const raw = [...(BASE_GROUPS.find((g) => g.name === name)?.tags || []), ...(EXTRA[name] || []).map(([t]) => t), ...(MORE[name] || [])];
  const tags = raw.filter((t) => { const k = t.toLowerCase(); if (taken.has(k)) return false; taken.add(k); return true; });
  return { name, tags };
}).filter((g) => g.tags.length);
export const ALL_TAGS = TAG_GROUPS.flatMap((g) => g.tags);
/** Short description for a tag (only the extra tags have one so far). */
export const TAG_DESCRIPTIONS = Object.fromEntries(Object.values(EXTRA).flat());
const lower = new Map(ALL_TAGS.map((t) => [t.toLowerCase(), t]));
import { filterText } from "./filter.js";
export const MAX_CUSTOM_TAG = 32;
/** A custom tag: letters, numbers, spaces and a few symbols. Rejected if the chat filter flags it. */
export function cleanCustomTag(raw) {
  const t = String(raw ?? "").normalize("NFC").replace(/\s+/g, " ").trim().replace(/^#+/, "");
  if (t.length < 2 || t.length > MAX_CUSTOM_TAG || !/^[\p{L}\p{N}][\p{L}\p{N} &+.'#/_-]*$/u.test(t)) return null;
  const r = filterText(t, { links: true, contact: true });
  if (r.blocked || r.masked || r.stripped) return null;
  return t;
}
/** Known tags keep their canonical spelling; anything else valid becomes a custom tag (unlimited vocabulary). */
export function normalizeTags(input, max = 8) {
  if (!Array.isArray(input)) return [];
  const out = [], seen = new Set();
  for (const raw of input) {
    const t = lower.get(String(raw).trim().toLowerCase()) || cleanCustomTag(raw);
    if (t && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); out.push(t); }
    if (out.length >= max) break;
  }
  return out;
}
