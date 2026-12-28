import type {
  AccentKey,
  Board,
  BoardItem,
  ItemType,
  PinoraState,
} from '../../shared/types'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

function makeItem(
  type: ItemType,
  id: string,
  title: string,
  createdAt: number,
  extra: Partial<BoardItem> = {},
): BoardItem {
  return { id, type, title, createdAt, ...extra }
}

/**
 * Realistic starter content. The same shape can be written straight to a
 * `boards` table / collection when a hosted backend is connected.
 */
export function createMockState(): PinoraState {
  const now = Date.now()

  const boards: Board[] = [
    {
      id: 'board-work',
      title: 'Work Project',
      description:
        'โปรเจกต์ redesign แอป Pinora และงานส่งมอบรอบแรกของทีม',
      category: 'Work · Q1 Launch',
      accent: 'violet',
      cover: '/covers/ui.jpg',
      archived: false,
      deletedAt: null,
      createdAt: now - 6 * DAY,
      updatedAt: now - 2 * HOUR,
      items: [
        makeItem(
          'task',
          'work-req',
          'สรุป requirement กับทีมก่อนวันศุกร์',
          now - 6 * DAY,
          {
            completed: true,
            description: 'คุยกับ PM และ Dev แล้วสรุปเป็นเอกสาร 1 หน้า',
          },
        ),
        makeItem(
          'task',
          'work-dashboard',
          'ออกแบบหน้า Dashboard เวอร์ชัน 2',
          now - 5 * DAY,
        ),
        makeItem(
          'task',
          'work-handoff',
          'ส่งมอบไฟล์ prototype ให้ developer',
          now - 4 * DAY,
        ),
        makeItem(
          'task',
          'work-test',
          'ทำ usability test กับผู้ใช้ 5 คน',
          now - 3 * DAY,
        ),
        makeItem('image', 'work-wireframe', 'Wireframe flow หน้า Home', now - 6 * DAY, {
          image: '/covers/workspace.jpg',
          description: 'ลำดับการ์ด ระยะห่าง และลำดับขั้นตอนการเพิ่มการ์ดใหม่',
        }),
        makeItem('image', 'work-mood', 'Moodboard สไตล์ภาพรวม', now - 5 * DAY, {
          image: '/covers/laptop.jpg',
          description: 'พื้นที่สีขาว สีม่วงลาเวนเดอร์ และแสงนุ่ม ๆ',
        }),
        makeItem(
          'link',
          'work-figma',
          'Design System & Component Library',
          now - 4 * DAY,
          {
            url: 'https://www.figma.com/community',
            description: 'รวมสี ฟอนต์ และ component ที่ใช้ทั้งโปรเจกต์',
            image: '/covers/ui.jpg',
          },
        ),
        makeItem('file', 'work-brief', 'Pinora_Project_Brief.pdf', now - 3 * DAY, {
          fileName: 'Pinora_Project_Brief.pdf',
          fileSize: 2_480_000,
          description: 'บรีฟโปรเจกต์ฉบับเต็ม 12 หน้า',
        }),
        makeItem(
          'note',
          'work-idea',
          'ไอเดียเล็ก ๆ ที่อยากใส่ในเวอร์ชันนี้',
          now - 2 * HOUR,
          {
            description:
              'ปุ่ม Save ที่กดได้จากทุกหน้า และสรุปสิ่งที่เก็บไว้ในสัปดาห์นี้ให้เห็นในหน้า Home',
          },
        ),
      ],
    },
    {
      id: 'board-study',
      title: 'Study & Learn',
      description:
        'คอร์สและบทเรียนที่กำลังเรียนอยู่ เก็บทั้งวิดีโอ บันทึกย่อ และแบบฝึกหัด',
      category: 'Learning · UX',
      accent: 'indigo',
      cover: '/covers/study.jpg',
      archived: false,
      deletedAt: null,
      createdAt: now - 14 * DAY,
      updatedAt: now - 6 * HOUR,
      items: [
        makeItem(
          'task',
          'study-read',
          'อ่านบทที่ 4: UX Research Methods',
          now - 14 * DAY,
          { completed: true },
        ),
        makeItem(
          'task',
          'study-mindmap',
          'ทำสรุป Mind Map บทที่ 5',
          now - 12 * DAY,
        ),
        makeItem(
          'task',
          'study-stats',
          'ทำแบบฝึกหัด Statistics บทที่ 3',
          now - 10 * DAY,
        ),
        makeItem('task', 'study-vocab', 'ทบทวนคำศัพท์ 50 คำ', now - 9 * DAY, {
          completed: true,
        }),
        makeItem(
          'task',
          'study-group',
          'ส่งงานกลุ่มก่อนเที่ยงคืนวันอาทิตย์',
          now - 8 * DAY,
        ),
        makeItem('image', 'study-mindmap-img', 'สรุป Mind Map: Design Thinking', now - 13 * DAY, {
          image: '/covers/books2.jpg',
          description: '5 ขั้นตอน ตั้งแต่ Empathize ไปจนถึง Test',
        }),
        makeItem('image', 'study-notes-img', 'บันทึกย่อคอร์ส Research', now - 11 * DAY, {
          image: '/covers/openbook.jpg',
          description: 'Preparation, Interview, Synthesis และ Presentation',
        }),
        makeItem(
          'link',
          'study-coursera',
          'Coursera – UI/UX Design Specialization',
          now - 14 * DAY,
          {
            url: 'https://www.coursera.org/specializations/ui-ux-design',
            description: 'คอร์สหลักที่เรียนอยู่ บทที่ 4–6',
            image: '/covers/study.jpg',
          },
        ),
        makeItem(
          'video',
          'study-video',
          'สอนทำ Research Plan ให้เข้าใจง่าย',
          now - 7 * DAY,
          {
            url: 'https://www.youtube.com/results?search_query=ux+research+plan',
            description: 'วิดีโอสรุปทีละขั้นตอนก่อนเริ่มเก็บข้อมูลจริง',
            image: '/covers/stationery.jpg',
          },
        ),
        makeItem(
          'note',
          'study-gestalt',
          'สูตรที่ต้องจำ: Gestalt Principles',
          now - 6 * HOUR,
          {
            description:
              'Proximity, Similarity, Closure, Continuity และ Figure/Ground ใช้จัดลำดับสายตาในหน้า Dashboard',
          },
        ),
        makeItem('file', 'study-file', 'Study_Notes_Chapter4.pdf', now - 8 * DAY, {
          fileName: 'Study_Notes_Chapter4.pdf',
          fileSize: 1_840_000,
          description: 'สรุปบทที่ 4 ฉบับย่อ อ่านก่อนสอบ',
        }),
      ],
    },
    {
      id: 'board-travel',
      title: 'Travel Bucket List',
      description:
        'สถานที่ที่ฝันอยากไป งบประมาณ และเช็กลิสต์ที่ต้องเตรียมก่อนออกเดินทาง',
      category: 'Travel · 2027',
      accent: 'rose',
      cover: '/covers/travel.jpg',
      archived: false,
      deletedAt: null,
      createdAt: now - 30 * DAY,
      updatedAt: now - 1 * DAY,
      items: [
        makeItem('task', 'travel-flight', 'จองตั๋วเครื่องบินไปอิตาลี', now - 30 * DAY),
        makeItem(
          'task',
          'travel-leave',
          'เช็กวันหยุดพักร้อนกับหัวหน้า',
          now - 28 * DAY,
          { completed: true },
        ),
        makeItem('task', 'travel-passport', 'ทำ Passport ใหม่', now - 26 * DAY),
        makeItem(
          'task',
          'travel-hotel',
          'จองที่พักล่วงหน้า 3 เดือน',
          now - 25 * DAY,
        ),
        makeItem('image', 'travel-santorini', 'Santorini ตอนพระอาทิตย์ตก', now - 30 * DAY, {
          image: '/covers/travel.jpg',
          description: 'เป้าหมายหลักของทริปนี้ วิว Caldera และบ้านสีขาวริมหน้าผา',
        }),
        makeItem('image', 'travel-beach', 'ชายหาดสีฟ้าใสที่อยากไปนอน', now - 29 * DAY, {
          image: '/covers/beach.jpg',
          description: 'หาดทรายละเอียด น้ำอุ่น และพระอาทิตย์ตกดิน',
        }),
        makeItem('image', 'travel-braies', 'ทะเลสาบ Braies ประเทศอิตาลี', now - 28 * DAY, {
          image: '/covers/mountain.jpg',
          description: 'เดินป่าเบา ๆ รอบทะเลสาบในฤดูใบไม้ผลิ',
        }),
        makeItem('image', 'travel-lavender', 'ทุ่งลาเวนเดอร์ Provence', now - 27 * DAY, {
          image: '/covers/lavender.jpg',
          description: 'ไปช่วงกลางมิถุนายนถึงกลางกรกฎาคม',
        }),
        makeItem(
          'link',
          'travel-stay',
          'ที่พักวิว Caldera ในซานโตรินี',
          now - 24 * DAY,
          {
            url: 'https://www.booking.com/',
            description: 'เก็บไว้ดูตอนจองจริง งบประมาณคืนละ 4,000–6,000 บาท',
            image: '/covers/travel.jpg',
          },
        ),
        makeItem('note', 'travel-budget', 'งบประมาณทริป 14 วัน', now - 20 * DAY, {
          description:
            'ตั๋วเครื่องบิน 28,000 + ที่พัก 24,000 + อาหารและเดินทาง 13,000 = 65,000 บาท',
        }),
        makeItem('file', 'travel-plan', 'Travel_Itinerary_2027.pdf', now - 18 * DAY, {
          fileName: 'Travel_Itinerary_2027.pdf',
          fileSize: 860_000,
          description: 'แพลนคร่าว ๆ 14 วัน ครอบคลุมอิตาลีและกรีซ',
        }),
      ],
    },
    {
      id: 'board-ideas',
      title: 'Ideas & Inspiration',
      description:
        'สี ฟอนต์ และรายละเอียดเล็ก ๆ ที่อยากหยิบมาใช้ในแบรนด์ Pinora',
      category: 'Creative · Moodboard',
      accent: 'amber',
      cover: '/covers/flowers.jpg',
      archived: false,
      deletedAt: null,
      createdAt: now - 9 * DAY,
      updatedAt: now - 2 * DAY,
      items: [
        makeItem(
          'task',
          'ideas-references',
          'รวบรวม reference สำหรับ Landing Page',
          now - 9 * DAY,
          { completed: true },
        ),
        makeItem(
          'task',
          'ideas-fonts',
          'ทดลองใช้ฟอนต์ Noto Sans Thai + Inter',
          now - 8 * DAY,
          { completed: true },
        ),
        makeItem('task', 'ideas-moodboard', 'ร่าง Moodboard เวอร์ชันแรก', now - 7 * DAY),
        makeItem('image', 'ideas-palette', 'Palette สีม่วงลาเวนเดอร์', now - 9 * DAY, {
          image: '/covers/ideas.jpg',
          description: 'สีหลัก #7C3AED และสีอ่อน #EDE9FE กับพื้นที่สีขาวสะอาด',
        }),
        makeItem('image', 'ideas-calm', 'Moodboard ห้องทำงานโทนอุ่น', now - 7 * DAY, {
          image: '/covers/interior2.jpg',
          description: 'เฟอร์นิเจอร์โทนครีม ไม้ธรรมชาติ และต้นไม้เล็ก ๆ',
        }),
        makeItem(
          'link',
          'ideas-dribbble',
          'Dribbble – Glassmorphism Dashboard',
          now - 6 * DAY,
          {
            url: 'https://dribbble.com/tags/glassmorphism',
            description: 'พื้นผิวโปร่งแสงกับพื้นหลังเบลอ ๆ ที่ดูสะอาดตา',
            image: '/covers/ui.jpg',
          },
        ),
        makeItem('note', 'ideas-tagline', 'Tagline idea', now - 5 * DAY, {
          description:
            '“Save it. Keep it. Find it.” สั้น จำง่าย และบอกประโยชน์ครบทั้งสามอย่าง',
        }),
        makeItem('note', 'ideas-details', 'รายละเอียดที่อยากลอง', now - 3 * DAY, {
          description:
            'เงานุ่ม สีม่วงหลัก #7C3AED พื้นหลังขาว และการ์ดมุมโค้ง 24–28px',
        }),
        makeItem('file', 'ideas-brand', 'Brand_Direction_v1.pdf', now - 4 * DAY, {
          fileName: 'Brand_Direction_v1.pdf',
          fileSize: 1_200_000,
          description: 'ทิศทางแบรนด์ โทนเสียง และตัวอย่างภาพ',
        }),
      ],
    },
    {
      id: 'board-cafes',
      title: 'Cafe & Slow Days',
      description:
        'ร้านโปรดสำหรับนั่งทำงานเงียบ ๆ และมุมพักผ่อนในวันหยุดสุดสัปดาห์',
      category: 'Lifestyle · Bangkok',
      accent: 'sky',
      cover: '/covers/cafes.jpg',
      archived: false,
      deletedAt: null,
      createdAt: now - 20 * DAY,
      updatedAt: now - 3 * DAY,
      items: [
        makeItem(
          'task',
          'cafe-signature',
          'ลองเมนู signature ของร้านใหม่',
          now - 20 * DAY,
          { completed: true },
        ),
        makeItem(
          'task',
          'cafe-friends',
          'ชวนเพื่อนไป Cafe Hopping วันเสาร์',
          now - 18 * DAY,
        ),
        makeItem(
          'task',
          'cafe-rainy',
          'ทำลิสต์ร้านที่อยากไปหน้าฝน',
          now - 16 * DAY,
        ),
        makeItem('image', 'cafe-latte', 'ลาเต้อาร์ตแก้วโปรด', now - 20 * DAY, {
          image: '/covers/cafes.jpg',
          description: 'หอม นุ่ม และไม่หวานเกินไป',
        }),
        makeItem('image', 'cafe-croissant', 'ครัวซองต์เนยสด อันนี้ต้องลอง', now - 19 * DAY, {
          image: '/covers/croissant.jpg',
          description: 'กรอบนอก นุ่มใน ทานคู่กับอเมริกาโน่ร้อน ๆ',
        }),
        makeItem('image', 'cafe-work', 'มุมนั่งทำงานเงียบ ๆ', now - 17 * DAY, {
          image: '/covers/cafe2.jpg',
          description: 'มีปลั๊กไฟเยอะ แสงธรรมชาติ และเพลงเบา ๆ',
        }),
        makeItem('image', 'cafe-evening', 'บรรยากาศร้านยามเย็น', now - 15 * DAY, {
          image: '/covers/cozy.jpg',
          description: 'ไฟสีอุ่น ๆ เหมาะกับการอ่านหนังสือตอนเย็น',
        }),
        makeItem(
          'link',
          'cafe-list',
          '20 คาเฟ่บรรยากาศดีในกรุงเทพฯ',
          now - 14 * DAY,
          {
            url: 'https://www.timeout.com/bangkok',
            description: 'คัดมาแล้วทั้งสายทำงานและสายถ่ายรูป',
            image: '/covers/cafes.jpg',
          },
        ),
        makeItem('note', 'cafe-rules', 'เกณฑ์ร้านโปรดของเรา', now - 3 * DAY, {
          description:
            'เงียบพอ มีปลั๊กไฟ Wi-Fi แรง และลาเต้ไม่หวานเกินไป',
        }),
      ],
    },
    {
      id: 'board-reading',
      title: 'Reading List',
      description:
        'หนังสือที่อ่านจบแล้ว กำลังอ่าน และเล่มต่อไปในลิสต์ของปีนี้',
      category: 'Reading · 2026',
      accent: 'emerald',
      cover: '/covers/reading.jpg',
      archived: false,
      deletedAt: null,
      createdAt: now - 40 * DAY,
      updatedAt: now - 5 * DAY,
      items: [
        makeItem(
          'task',
          'read-money',
          'อ่าน The Psychology of Money จบเล่ม',
          now - 40 * DAY,
          { completed: true },
        ),
        makeItem('task', 'read-review', 'เขียนรีวิวหนังสือ 3 เล่ม', now - 36 * DAY),
        makeItem(
          'task',
          'read-next',
          'เลือกหนังสือเล่มต่อไปของเดือน',
          now - 34 * DAY,
          { completed: true },
        ),
        makeItem('image', 'read-stack', 'กองหนังสือที่ตั้งใจว่าจะอ่านปีนี้', now - 40 * DAY, {
          image: '/covers/openbook.jpg',
          description: 'คัดมาแล้ว 6 เล่ม อ่านเดือนละเล่ม',
        }),
        makeItem('image', 'read-shelf', 'ชั้นหนังสือในฝัน', now - 38 * DAY, {
          image: '/covers/books2.jpg',
          description: 'มุมอ่านหนังสือที่อยากมีไว้ในบ้าน',
        }),
        makeItem(
          'link',
          'read-atomic',
          'Atomic Habits – James Clear',
          now - 35 * DAY,
          {
            url: 'https://jamesclear.com/atomic-habits',
            description: 'หนังสือที่อยากกลับมาอ่านซ้ำเรื่องการสร้างนิสัยเล็ก ๆ',
            image: '/covers/reading.jpg',
          },
        ),
        makeItem(
          'link',
          'read-zero',
          'Zero to One – สรุปหนังสือใน 10 นาที',
          now - 32 * DAY,
          {
            url: 'https://www.youtube.com/results?search_query=zero+to+one+summary',
            description: 'สรุปสั้น ๆ ก่อนตัดสินใจหยิบเล่มเต็มมาอ่าน',
          },
        ),
        makeItem('note', 'read-quote', 'Quote ที่ชอบ', now - 10 * DAY, {
          description:
            '“You do not rise to the level of your goals. You fall to the level of your systems.” — James Clear',
        }),
        makeItem('file', 'read-notes', 'Reading_Notes_2026.pdf', now - 12 * DAY, {
          fileName: 'Reading_Notes_2026.pdf',
          fileSize: 640_000,
          description: 'บันทึกย่อจากหนังสือ 4 เล่มแรกของปี',
        }),
      ],
    },
  ]

  return {
    version: 1,
    owner: {
      name: 'มินท์ ธารา',
      email: 'mint@pinora.app',
      initials: 'ม',
    },
    boards,
  }
}

export const ACCENT_KEYS: AccentKey[] = [
  'violet',
  'indigo',
  'rose',
  'amber',
  'sky',
  'emerald',
]
