import { Controller, Get } from '@nestjs/common';
import { readReferences } from './cache';
@Controller('valuation-v2')
export class ReferencesController {
  @Get('references') references() {
    return readReferences();
  }
}
