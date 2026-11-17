export interface FileSelectFilter {
  name: string
  extensions: string[]
}

export class FormField {
  fieldName: string
  required: boolean

  constructor(fieldName: string, required = true) {
    this.fieldName = fieldName
    this.required = required
  }
}

export class FormField_Text extends FormField {}
export class FormField_Textarea extends FormField {}
export class FormField_Number extends FormField {}
export class FormField_Date extends FormField {}
export class FormField_SelectFolder extends FormField {}
export class FormField_Tags extends FormField {}
export class FormField_Checkbox extends FormField {}

export class FormField_Select extends FormField {
  options: string[]

  constructor(fieldName: string, options: string[], required = true) {
    super(fieldName, required)
    this.options = options
  }
}

export class FormField_Radio extends FormField {
  options: string[]

  constructor(fieldName: string, options: string[], required = true) {
    super(fieldName, required)
    this.options = options
  }
}

const ENGINE_NAMES = [
  "Unity",
  "Unreal Engine",
  "Godot",
  "CryEngine",
  "Source Engine",
  "Electron",
  "NW.js",
  "Tauri",
  "GameMaker Studio",
  "Defold",
  "Cocos2d",
  "Cocos Creator",
  "Phaser",
  "Love2D",
  "MonoGame",
  "XNA",
  "libGDX",
  "Bevy",
  "HaxeFlixel",
  "GDevelop",
  "Ren'Py",
  "TyranoBuilder",
  "TyranoScript",
  "Kirikiri / 吉里吉里",
  "Kirikiri Z",
  "CatSystem2",
  "Ethornell (BGI)",
  "Entis",
  "NScripter",
  "ONScripter",
  "Artemis Engine",
  "Visual Novel Maker",
  "MondayOFF VN Engine",
  "Unity + VN Framework",
  "Godot + VN Plugin",
  "RPG Maker 2000/2003",
  "RPG Maker XP",
  "Rpg Maker VX",
  "RPG Maker VX Ace",
  "RPG Maker MV",
  "RPG Maker MZ",
  "Wolf RPG",
  "SRPG Studio",
  "Pixel Game Maker MV",
  "RPG Developer Bakin",
  "Twine",
  "Ink",
  "Yarn Spinner",
  "Scratch",
  "Construct",
  "Clickteam Fusion",
  "Flash / ActionScript",
  "Java",
  "Python / Pygame",
  "C++ 自研引擎",
  "其他",
]

export class FormField_SelectEngine extends FormField {
  options: { name: string; icon: string }[] = ENGINE_NAMES.map(name => ({
    name,
    icon: 'icon:software',
  }))
}

export class FormField_SelectFile extends FormField {
  filters: FileSelectFilter[]

  constructor(fieldName: string, filters: FileSelectFilter[], required = true) {
    super(fieldName, required)
    this.filters = filters
  }
}

export class FormField_SelectSingleImageFile extends FormField_SelectFile {}

const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg']

export class FormField_SelectGameCover extends FormField_SelectFile {
  constructor(fieldName: string, required = true) {
    super(fieldName, [{ name: '图片文件', extensions: [...IMAGE_EXTENSIONS] }], required)
  }
}

export class FormField_SelectMangaCover extends FormField_SelectFile {
  constructor(fieldName: string, required = true) {
    super(fieldName, [{ name: '图片文件', extensions: [...IMAGE_EXTENSIONS] }], required)
  }
}

export class FormField_SelectVideoThumbnail extends FormField_SelectFile {
  constructor(fieldName: string, required = true) {
    super(fieldName, [{ name: '图片文件', extensions: [...IMAGE_EXTENSIONS] }], required)
  }
}
