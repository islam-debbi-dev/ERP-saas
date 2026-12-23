# Ticket printing (80 mm, Bluetooth)

The BL and the versement receipt print from the phone on a paired Bluetooth
ticket printer. Android only: iOS gives apps no access to these printers.

- **Printer**: 80 mm paper, 72 mm printed at 203 dpi (576 dots), ESC/POS,
  Bluetooth serial port. Target model: Xprinter XP-P801A (USB + Bluetooth).
- **Setup**: pair it in the phone's Bluetooth settings (PIN usually `0000` or
  `1234`), then Plus > Imprimante > pick it > "Imprimer un ticket de test".
- **How**: `lib/features/printing` builds a `Ticket` from the document the API
  saved, `lib/core/printing/ticket_raster.dart` draws it as an image (the
  printers' own fonts have no reliable Arabic), `escpos.dart` wraps it in
  `GS v 0` slices, and `BluetoothPrinterChannel.kt` sends it.
- **Printing never writes anything to the API.** A printer that fails cannot
  touch a sale or a versement.
- **What it shows** (owner's choice): the company's name, address and phone, the
  client's name only, TTC line prices and Total TTC. The fiscal
  fingerprint closes it. HT, TVA, RC, NIF and the software version stay on the
  PDF. Line amounts always add up to the document's total.
- **DUPLICATA**: from the second ticket of a document *on this phone*, and after
  a cut in the middle of one. The API's PDF counts its own copies: the two do
  not know each other.
- **Offline**: needs no connection once the company header was read once.
- **Bon and reçu provisoires**: a sale or a versement made without a connection
  prints from the phone's own copy (`provisional_ticket.dart`), with the phone's
  `HL-` reference and no fingerprint. Once the API gave the number, "Mes
  opérations" prints the numbered document instead.
- **New document**: extend `TicketDocument` and put it in `TicketActions`.

## Check on the real printer

1. Test ticket: Arabic names joined and readable, both edges (`|<` and `>|`)
   there, nothing cut at the bottom.
2. A BL of 1 line, then one of 30 lines or more: complete, no blank bands.
3. Printer off, then paper out, then switched off in the middle: a clear
   message each time, and "Réimprimer" works after.
4. Print the same BL twice: the second says DUPLICATA.
5. Airplane mode with Bluetooth on: a BL already saved still prints, and a new
   sale prints its bon provisoire.
