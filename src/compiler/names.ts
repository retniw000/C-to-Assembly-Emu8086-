// Assembler words a C name must not use as an emu8086 symbol.
const WORDS = `
ax bx cx dx al ah bl bh cl ch dl dh si di bp sp ip cs ds es ss
aaa aad aam aas adc add and call cbw clc cld cli cmc cmp cmpsb cmpsw cwd daa das dec div hlt
idiv imul in inc int into iret ja jae jb jbe jc jcxz je jg jge jl jle jmp jna jnae jnb jnbe jnc
jne jng jnge jnl jnle jno jnp jns jnz jo jp jpe jpo js jz lahf lds lea les lock lodsb lodsw loop
loope loopne loopnz loopz mov movsb movsw mul neg nop not or out pop popa popf push pusha pushf rcl
rcr rep repe repne repnz repz ret retf rol ror sahf sal sar sbb scasb scasw shl shr stc std sti
stosb stosw sub test wait xchg xlat xlatb xor
bound enter leave ins outs insb insw outsb outsw str arpl lar lsl ltr sldt smsw lmsw clts verr verw
lgdt lidt sgdt sidt
db dw dd dq dt dup offset ptr byte word dword qword far near short org proc endp end segment ends
assume model stack data code name title page length size type seg high low mod eq ne lt gt le ge
equ macro endm local public extrn extern include this label even align comment record width mask
struc endif if else ifdef ifndef exitm purge rept irp irpc at common group small tiny medium large
huge compact flat
main start prog_end print_num read_num read_char print_str read_str
putc print printn gotoxy cursoroff cursoron scan_num print_num_uns print_string get_string
clear_screen pthis define_scan_num define_print_num define_print_num_uns define_print_string
define_get_string define_clear_screen define_pthis
`;

const RESERVED = new Set(WORDS.split(/\s+/).filter(Boolean));

// Shapes of labels the generator makes up itself.
const GENERATED = /^(if_else|if_end|while_top|while_end|for_top|for_next|for_end|do_top|do_next|do_end|and_false|or_true|cmp_true|cmp_end|skip|msg|nl)\d*$|^(pn|rn|rc|rs|ps)_/;

/** Maps C names to assembler symbols. MASM symbols are case-insensitive. */
export class NameTable {
  private map = new Map<string, string>();
  private used = new Set<string>();

  resolve(cName: string): string {
    const known = this.map.get(cName);
    if (known) return known;
    let asm = cName;
    while (this.clashes(asm)) asm += '_v';
    this.map.set(cName, asm);
    this.used.add(asm.toLowerCase());
    return asm;
  }

  private clashes(n: string): boolean {
    const low = n.toLowerCase();
    return RESERVED.has(low) || GENERATED.test(low) || this.used.has(low) || low.endsWith('_ret');
  }
}
