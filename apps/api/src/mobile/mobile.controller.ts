import { Controller, Get, Inject } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators';
import { APP_CONFIG, type AppConfig } from '../config/app-config';

export interface MobileAppVersion {
  latest: string | null;
  minSupported: string | null;
  apkUrl: string | null;
  notes: string | null;
}

/** What the Android app (installed from our own APK, not the Play Store) asks at start. */
@Controller('mobile')
export class MobileController {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** Public: an app too old to sign in must still learn that it has to update. */
  @Public()
  // 60, not less: many phones share one carrier IP.
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('app-version')
  appVersion(): MobileAppVersion {
    return {
      latest: this.config.MOBILE_LATEST_VERSION ?? null,
      minSupported: this.config.MOBILE_MIN_VERSION ?? null,
      apkUrl: this.config.MOBILE_APK_URL ?? null,
      notes: this.config.MOBILE_RELEASE_NOTES ?? null,
    };
  }
}
